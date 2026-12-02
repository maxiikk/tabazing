// Windowful tabs switcher UI. Runs as an extension page, either in an iframe on
// top of the current web page (mode "overlay") or in a small popup window on
// pages extensions can't touch (mode "window").
//
// Data flow: load() reads tabs/windows/sessions + stored previews once ->
// derive() builds the visible, selectable `entries` from state + filters ->
// render() draws them. Every user action updates state and calls refresh(), or redraw() when the same
// cards stay in the same order (a tick, a star...): then only the cards it changed are built again.
//
// Security: in overlay mode this page is embedded in an untrusted web page.
// The page can't read our DOM or storage, but it CAN see and restyle the
// <iframe> element (e.g. make it invisible and trick you into clicking). So:
//   - nothing runs until the one-time launch token checks out. In a popup
//     window it's in our URL; in an overlay it arrives by postMessage from
//     the content script, so the page never sees it;
//   - mouse clicks only count while the overlay is fully visible and
//     unobstructed (IntersectionObserver v2); if the page hides or covers it,
//     action keys close it instead of acting on something you can't see;
//   - all page-provided text (titles, URLs) is rendered with textContent.

// First: in Firefox's overlay the APIs this page lacks are put in place before any module uses them (utils/api-bridge.js).
import { onBackgroundMessage, onStorageChange, onBackgroundStopped } from './utils/api-bridge.js';
import { MESSAGE, KEY, FRAME_MESSAGE, LIMITS, REVIEW_URL, REPO_URL, CHANGELOG_URL, VERSION, siteUrl, launchShow } from './utils/constants.js';
import { THEMES, SEARCH_LIMITS, AUTO_SLEEP_MINUTES, AUTO_ARCHIVE_DAYS, getChanged, getNoCapture, getMru, getPreviews, getClosedLog, getSlept, consumeLaunch, getReview, updateReview, getOnboard, updateOnboard, getCaptureNote, getStars, toggleStar, getNotes, setNote, getSharpPreview, getSnoozed, addSnoozed, removeSnoozed, getWoken, getView, updateView, setResume, takeResume, getPreferences, updatePreferences, getPaletteRecent, notePaletteRecent, getGroup, setGroup, getClosedHidden, hideClosed, closedKey, getBookmarkNotes, putBookmarkNotes, setBookmarkNote, checkStandby, cleanLaunch, getFavicons, getUnseen, getTitles, setTitle } from './utils/store.js';
import { reviewPrompt, dayOf } from './utils/review.js';
import { timeAgo, localizePage, setLang, languageLoaded, uiLang, isRtl } from './utils/i18n.js';
import { translate, getLocale, setLocale } from './utils/translations.js';
import { isOwnUrl, normalizeUrl, isWorthReopening, isCapturableUrl } from './utils/extension.js';
import { applyAccent, ACCENTS } from './utils/accent.js';
import { faviconHost } from './utils/favicons.js';
import { IS_FIREFOX, closedTime, folderTypeOf, topFolder } from './utils/browser.js';
// What each of ACCENTS is called (Settings reads it out): settingsAccentName's choices, in the same order.
const ACCENT_NAMES = ['sky', 'teal', 'green', 'yellow', 'orange', 'red', 'pink', 'lavender'];
import { ARCHIVE_FOLDER, getArchived, addArchived, removeArchived } from './utils/archive.js';
import { makeBackup, restoreBackup, readBackup, unzipFiles, zipFiles, backupName } from './utils/backup.js';
import { loadMedia, mediaAction } from './utils/media.js';
import { MEDIA_KINDS, SORT_ORDERS, NAME_TOKENS, CONVERT_FORMATS, isStream, extensionOf, extensionFor, fillPattern, safeFileName, safeFolder, filterMedia, sortMedia, countKinds, formatBytes, formatDuration, canConvert, playlistText, csvText } from './utils/media-files.js';
import { asUrl, googleUrl, linksIn } from './utils/web.js';
import { quick, convertCurrency } from './utils/quick.js';
import { compareVersions, releasesToShow, inlineMarkdown } from './utils/releases.js';
import { weatherCondition } from './utils/lookups.js';
import { GROUP_COLORS, putInGroup, cleanGroup, groupOf } from './utils/groups.js';
import { fold } from './utils/page-text.js';
import { HIGHLIGHT_COLORS, highlightKey, getHighlights, highlightCounts, removeHighlights, restoreHighlights, highlightsMarkdown, orderOnPage, textFragmentLink } from './utils/highlights.js';
import { snoozeTimes, whenLabel } from './utils/snooze.js';
import { WINDOW_NAMES, getWindowNames, cleanWindowNames, windowNamesOf, windowUrls, setWindowName } from './utils/window-names.js';
import { siteInfo, siteScope, SITE_ADDRESSES } from './utils/sites.js';
import { parseQuery, onSite, SEARCH_SOURCES } from './utils/query.js';
import { getChoices, choiceWeights, clearChoices } from './utils/choices.js';
import { WORKSPACE_LIMITS, getWorkspaces, updateWorkspaces, getWorkspaceTabs, workspaceIndex, memberOf, isMemberUrl, ruleMatches, workspaceId, freeKey, moveMembers, haveWorkspaces } from './utils/workspaces.js';
import { WORKSPACE_WINDOW_CHOICES, WORKSPACE_JOIN_CHOICES, WORKSPACE_LEAVE_CHOICES } from './utils/store.js';
import { CARD_BUTTON_CHOICES, CARD_PICTURE_CHOICES, PICTURE_HEIGHT_CHOICES, CARD_SPACING_CHOICES, TEXT_SIZE_CHOICES, SHOW_HOST_CHOICES } from './utils/store.js';
import { PALETTE_THEME_CHOICES, PALETTE_POSITION_CHOICES, PALETTE_WIDTH_CHOICES, PALETTE_DENSITY_CHOICES, PALETTE_SCOPE_CHOICES, isPaletteCombo, getPaletteQueries, notePaletteQuery, forgetPaletteHistory } from './utils/store.js';

// ----------------------------------------------------------------- timings
// How long opening takes, as performance marks and measures (DevTools > Performance, or timings() below):
//   tabazing:module    page start -> this script running (loading and parsing the code and the dictionaries)
//   tabazing:cards     launched -> the first cards drawn (an overlay is prepared ahead and waits for its launch)
//   tabazing:prepare   a prepared frame reading and drawing everything ahead (before any launch)
//   tabazing:render    the first draw itself (building the cards and laying them out), launched or not
//   tabazing:visible   launched -> the first frame after the switcher showed itself (on screen from then)
//   tabazing:previews  launched -> every open tab's preview drawn
//   tabazing:search    a keystroke in the search box -> its results drawn (the last one)
const mark = (name) => { try { performance.clearMarks('tabazing:' + name); performance.mark('tabazing:' + name); } catch {} };
const measure = (name, from) => { try { performance.clearMeasures('tabazing:' + name); performance.measure('tabazing:' + name, from && 'tabazing:' + from, 'tabazing:' + name + '-end'); } catch {} };
const markEnd = (name, from) => { mark(name + '-end'); measure(name, from); };
/** The measured times in milliseconds (rounded), by name: { module, render, cards, previews, search }. */
function timings() {
  const out = {};
  for (const entry of performance.getEntriesByType('measure')) if (entry.name.startsWith('tabazing:')) out[entry.name.slice(9)] = Math.round(entry.duration);
  return out;
}
markEnd('module');

let CONTEXT = null; // set once the launch token has been verified (see boot)

const byId = (id) => document.getElementById(id);
const elements = {
  app: byId('app'), bar: document.querySelector('.bar'), search: byId('search'), count: byId('count'),
  windows: byId('windows'), tools: byId('tools'), scroller: byId('scroller'), newTab: byId('new-tab'),
  starFilter: byId('star-filter'), starCount: byId('star-count'), quickFilters: byId('quick-filters'), mergeButton: byId('merge-button'), mergeText: byId('merge-text'),
  snoozedSection: byId('snoozed-section'), snoozedGrid: byId('snoozed-grid'), sort: byId('sort'), sweepText: byId('sweep-text'), closedHeading: byId('closed-heading'),
  openGrid: byId('open-grid'), openEmpty: byId('open-empty'),
  closedSection: byId('closed-section'), closedGrid: byId('closed-grid'),
  keysButton: byId('keys-button'), closedMore: byId('closed-more'), downloadsButton: byId('downloads-button'), downloadsCount: byId('downloads-count'),
  sweepButton: byId('sweep-button'),
  duplicatesButton: byId('duplicates-button'), duplicatesText: byId('duplicates-text'),
  alert: byId('alert'), alertText: byId('alert-text'), alertButton: byId('alert-button'),
  actions: byId('actions'), actionsCount: byId('actions-count'), actionsButtons: byId('actions-buttons'), selectAll: byId('select-all'), selectNone: byId('select-none'), actionsHint: byId('actions-hint'),
  body: byId('body'),
  toast: byId('toast'), clip: byId('clip'), modal: byId('modal'), dialog: byId('dialog'),
  live: byId('live-status'), liveAlert: byId('live-alert'), archiveButton: byId('archive-button'), menuButton: byId('menu-button'), drawerBack: byId('drawer-back'),
  player: byId('player'), playerPicture: byId('player-picture'), playerTitle: byId('player-title'), playerSubtitle: byId('player-subtitle'),
  playerPrevious: byId('player-previous'), playerToggle: byId('player-toggle'), playerNext: byId('player-next'), playerMore: byId('player-more'),
  palette: byId('palette'), paletteInput: byId('palette-input'), paletteList: byId('palette-list'), paletteFoot: byId('palette-foot'),
  paletteScopes: byId('palette-scopes'), paletteStatus: byId('palette-status'),
  openHeading: byId('open-heading'), groupLeave: byId('group-leave'), groupDot: byId('group-dot'), groupCount: byId('group-count'), workspaces: byId('workspaces'),
  workspaceEmpty: byId('workspace-empty'), openClosed: byId('workspace-open-closed'), openClosedText: byId('workspace-open-closed-text'),
  workspaceNote: byId('workspace-note'),
};

// Mac keyboards: Option instead of Alt, and the "delete" key is Backspace.
const IS_MAC = /mac/i.test((navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '');

// -------------------------------------------------------------------- state
const state = {
  tabs: [],        // chrome.tabs.Tab[], most recently used first
  previews: {},    // tabId -> { img, url, t }
  closed: [],      // every closed tab/window we know of, newest first: [{ id, kind: 'tab'|'window', url, title, ts, count, session, fields, preview }]
  windows: [],     // [{ id, label, count, activeTitle }]
  scope: 'all',    // 'all' or a windowId
  query: '',
  entries: [],     // derived: [{ kind: 'tab'|'closed', key, tab?, item?, preview }]
  openCount: 0,
  selected: 0,
  holding: false,  // Alt still held from Alt+Q / Alt+W? They work like Alt+Tab: letting go of Alt switches
  done: false,
  cardWidth: 320,      // current open-card width (px), set by render()
  slept: new Set(), // ids of tabs we saw Chrome discard in this browser session
  sections: [],    // derived: [{ key, title, entries }] for the open tabs (one plain list, or one per page in the duplicates view)
  mruOrder: [],    // derived: open entries in most-recently-used order (what Alt+Q cycles through)
  savedCount: 0,
  hostAllowed: true,   // does Windowful tabs have access to all sites (not withheld by Chrome's Site access setting)?
  modal: null,     // 'tour' | 'ask' | 'whats-new' | 'bookmark' | 'bookmark-edit' while a dialog is open
  sort: 'recent',  // the Sort dropdown: 'recent' | 'order' | 'name' (Alt+Q always cycles by recent use)
  cardSize: 'default', // Settings: 'default' | 'small' | 'list' cards
  starOnly: false, // the Starred filter is on
  stars: {},       // normalized URL -> { u, ti, t } starred pages
  favicons: {},    // Firefox: host -> its icon, a data: URL (utils/favicons.js)
  notes: {},       // normalized URL -> { u, n, t } notes on tabs
  highlightCounts: {}, // normalized URL -> how many highlights its page has (utils/highlights.js), for the cards' mark
  highlightsView: null, // the Highlights dialog while it is open (openHighlights)
  allWindows: false, // Settings: show the tabs of every window (else only the one Windowful tabs was opened in)
  otherWindows: [], // ids of the other normal windows ("Merge" pulls their tabs in)
  windowNames: {},  // window id -> the name it was given (utils/window-names.js), for those that have one
  filter: null,    // quick filter: null | 'audio' | 'pinned' | 'asleep' | 'note'
  snoozed: [],     // [{ id, url, title, at, windowId, pinned }] closed for now, reopened later
  snoozePreviews: {}, // normalized URL -> preview, for the snoozed section
  snoozeCount: 0,  // derived: snoozed cards shown (they follow the open tabs in state.entries)
  marks: null,     // the bookmarks, flat: [{ title, url, path }] (read on the first search)
  found: [],       // derived: open tabs matching the search, best first (the dropdown)
  history: null,   // recent history (90 days), read on the first search: [{ url, title, t, n }]
  historyQuery: { query: '', items: [] }, // Chrome's own history search for the current text (reaches further back)
  foundClosed: [], // derived: recently closed tabs matching the search (the dropdown)
  foundQuery: '',      // the text `found` and `foundClosed` are for (trimmed, lower case)
  palette: null,   // the command palette, while it shows: { from: 'shortcut' | 'switcher', saved, hi, items }
  paletteRecent: [],   // ids of the palette's actions, most recently run first (utils/store.js getPaletteRecent)
  paletteQueries: [],  // ...and what was typed in it before running something, newest first (getPaletteQueries)
  dropdown: { items: [], highlighted: 0, hidden: false }, // the dropdown under the search box: rows, the highlighted one
  collapsed: new Set(), // section keys the user collapsed (kept between opens)
  peek: new Set(),      // collapsed sections opened for this visit only (Alt+Q landed on a tab inside)
  capturing: null,      // tab id whose preview is being captured from its card
  starPreviews: {},     // normalized URL -> preview, for starred pages that aren't open
  matchCount: 0,        // open tabs that match the filters, collapsed or not
  picked: new Set(),    // tab ids ticked for a quick action (close, copy, move...)
  undo: [],             // what can be undone, last at the end: [{ kind: 'close'|'merge'|'move', tabs: undoRecord(...), at }] (Ctrl+Z)
  lastPick: null,       // the last card ticked: where a Shift+click on a tick box, or Shift+arrows, range from
  shiftBase: null,      // the ticks before a run of Shift+arrows began (the run's range is added to them)
  preferences: null,    // the settings (utils/store.js getPreferences), as load() last read them
  woken: {},            // tab id -> when a snooze brought it back (utils/store.js getWoken): "Back from snooze"
  hits: null,           // derived while searching: keys of the cards that match it (the others are dimmed)
  closedMore: false,    // "Show more" under Recently closed: everything up to the search's limit
  noCapture: new Set(),     // pages Chrome refused to screenshot: no "Capture preview" there
  toSleep: new Set(),   // tab ids to unload when the switcher closes
  duplicatesView: false,     // showing only the duplicate copies, before closing them
  matches: [],          // derived: the open tabs the filters let through
  archived: null,       // the "Tabs Archive" bookmarks folder: [{ id, url, title, t }] newest first (utils/archive.js)
  archivePreviews: {},  // normalized URL -> preview, for archived pages
  archiveSelected: 0,           // the selected card in the archive overlay
  historyView: null,           // the history overlay while it is open: its pages (entries), the selected one, its parts
  bookmarksView: null,            // the bookmarks overlay while it is open: the tree by id, open folders, picked bookmarks, the rows shown
  bookmarkNotes: {},    // notes on bookmarks, by bookmark id (utils/store.js getBookmarkNotes)
  backup: null,         // the Backup & Restore dialog while it is open
  urlTabs: new Map(),   // normalized URL -> ids of the tabs open there (load())
  previewPending: new Set(), // tab ids whose previews aren't read yet (boot: the first cards' come first)
  media: [],            // what plays in the tabs, playing first (utils/media.js mediaEntries): the player and its list
  mediaCurrent: null,   // tab id of the media the player shows (chosen in its list, or last used); else the first
  mediaPreviews: {},    // normalized URL -> preview (or null: none), for media tabs the cards don't show
  groups: new Map(),    // Chrome's tab groups: id -> { id, title, color, windowId }
  group: null,          // the tab group the switcher is inside of (utils/store.js getGroup), until it is left
  inGroup: null,        // derived: that group, while some of the loaded tabs are in it (the group view shows)
  tileOf: new Map(),    // derived: a grouped tab's key -> its group tile's key (where the tab is on screen)
  steps: null,          // derived: the cards Alt+Q steps through when group tiles stand for some tabs (else state.matches)
  cardCount: 0,         // derived: the open-tab cards shown (a group tile is one)
  closedHidden: {},     // "Recently closed" entries removed from the list (utils/store.js getClosedHidden)
  leftGroup: null,      // the group Alt+Q / Alt+W just stepped out of (this open only: not shown again on a reload)
  searchSource: 'all',  // the search's filter (its buttons, Alt+↓ / Alt+↑): one of SEARCH_SOURCES (utils/query.js)
  pageText: { query: '', found: new Map() }, // the background's answer for searching inside pages: tab id -> { hits, snippet }
  changed: {},          // tab id -> when its title or icon changed while nobody looked at it (utils/store.js getChanged): "Updated"
  unseen: {},           // tab id -> when it opened in the background, not looked at since (utils/store.js getUnseen): "New"
  titles: {},           // normalized URL -> { u, n, t } the names given to tabs (utils/store.js getTitles), shown instead of their pages' titles
  jump: null,           // the jump letters, while they show (Alt+J): { labels: Map(card key -> letters), typed, keys (the cards they were given for) }
  choices: null,        // what the search learned: which result was chosen for what was typed (utils/choices.js), read on the first search
  related: null,        // the related tabs view: { tabId, title, why: Map(tab id -> why) } (showRelated), or null
  workspaces: [],       // the workspaces (utils/workspaces.js getWorkspaces)
  workspace: null,      // the id of the one in use: only its tabs show (null: all of them)
  workspaceTabs: {},    // which open tab is which workspace's tab, or joined one: tab id -> { workspace id: member id | '' } (getWorkspaceTabs)
  workspaceLast: null,  // the id of the one in use before it (Alt+Shift+` goes back to it; null: all tabs)
  workspaceOthers: [],  // the other windows' tabs while only this window's show (Settings): which workspaces are open, and which of their tabs
  memberPreviews: {},   // normalized URL -> preview, for the closed tabs of the workspace in use (their cards)
  memberCount: 0,       // derived: the closed tabs of the workspace in use shown as cards (after its open ones)
  workspaceLook: null,  // { id, current, closed, last?, seen?, asked? }: the workspace shown here that isn't the one in use (looked into from
                        // its menu, or kept on screen once it closed, `closed`: `last` the one before it then; `seen` closed here, `asked`
                        // to be in use again once open again: endClosedLook), while the one in use is still `current`
  inWorkspace: null,    // derived: the id of the workspace whose view shows (its tabs in the other windows too), or null
};

// ---------------------------------------------------------------- icons
const ICON = {
  moon: '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M13.5 10.2A5.8 5.8 0 0 1 5.8 2.5a5.8 5.8 0 1 0 7.7 7.7Z" fill="currentColor"/></svg>',
  history: '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M2.5 8a5.5 5.5 0 1 0 1.6-3.9M2.5 2.5v2.8h2.8M8 5v3.2l2.2 1.4" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  speaker: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M2 6h2.5L8 3v10L4.5 10H2z" fill="currentColor"/><path d="M10.5 5.5a3.5 3.5 0 0 1 0 5M12.3 3.8a6 6 0 0 1 0 8.4" stroke="currentColor" stroke-width="1.2" fill="none" stroke-linecap="round"/></svg>',
  close: '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
  camera: '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M2.5 5.5h2.2l1.2-1.8h4.2l1.2 1.8h2.2v7h-11z" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linejoin="round"/><circle cx="8" cy="8.8" r="2" stroke="currentColor" stroke-width="1.3" fill="none"/></svg>',
  window: '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><rect x="2" y="3" width="12" height="10" rx="1.5" stroke="currentColor" stroke-width="1.3" fill="none"/><path d="M2 6h12" stroke="currentColor" stroke-width="1.3"/></svg>',
  star: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M8 1.8l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.6l-3.8 2 .7-4.3-3.1-3 4.3-.6z" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round" fill="var(--star-fill, none)"/></svg>',
  chevron: '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M4 6l4 4 4-4" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  windows: '<svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true"><rect x="1.5" y="4" width="9" height="8" rx="1.3" stroke="currentColor" stroke-width="1.3" fill="none"/><path d="M5.5 4V2.8a1 1 0 0 1 1-1h7a1 1 0 0 1 1 1v6.4a1 1 0 0 1-1 1h-3" stroke="currentColor" stroke-width="1.3" fill="none"/></svg>',
  more: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><circle cx="3.5" cy="8" r="1.4" fill="currentColor"/><circle cx="8" cy="8" r="1.4" fill="currentColor"/><circle cx="12.5" cy="8" r="1.4" fill="currentColor"/></svg>',
  check: '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  note: '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M3 2.5h10v7l-4 4H3z" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linejoin="round"/><path d="M9 13.5v-4h4M5.5 5.5h5M5.5 7.5h3" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  clock: '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><circle cx="8" cy="8.5" r="5.5" stroke="currentColor" stroke-width="1.3" fill="none"/><path d="M8 5.5v3.2l2 1.3M5 1.8 3 3.4M11 1.8l2 1.6" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  merge: '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M3 3.5h6.5M3 8h10M3 12.5h6.5M10.5 5.5 13 8l-2.5 2.5" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  link: '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M6.8 9.2a2.8 2.8 0 0 0 4 0l2-2a2.8 2.8 0 0 0-4-4l-.8.8M9.2 6.8a2.8 2.8 0 0 0-4 0l-2 2a2.8 2.8 0 0 0 4 4l.8-.8" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linecap="round"/></svg>',
  markdown: '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><rect x="1" y="3.5" width="14" height="9" rx="1.5" stroke="currentColor" stroke-width="1.2" fill="none"/><path d="M3.5 10V6l1.8 2 1.8-2v4M10.5 6v4M9 8.5l1.5 1.5L12 8.5" stroke="currentColor" stroke-width="1.2" fill="none" stroke-linejoin="round"/></svg>',
  pin: '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M6 2.5h4l-.6 4 2.6 2.5H4l2.6-2.5zM8 9v4.5" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linejoin="round" stroke-linecap="round"/></svg>',
  reload: '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M13.2 8.2A5.2 5.2 0 1 1 11.6 4.4M13.2 2.4v3.2H10" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  duplicate: '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5" stroke="currentColor" stroke-width="1.3" fill="none"/><path d="M10.5 5.5V4a1.5 1.5 0 0 0-1.5-1.5H4A1.5 1.5 0 0 0 2.5 4v5A1.5 1.5 0 0 0 4 10.5h1.5" stroke="currentColor" stroke-width="1.3" fill="none"/></svg>',
  muted: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M2 6h2.5L8 3v10L4.5 10H2z" fill="currentColor"/><path d="M10.5 6l4 4M14.5 6l-4 4" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>',
  tab: '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M1.8 13.5V5.2c0-.7.5-1.2 1.2-1.2h3.4l1.4 2h5.2c.7 0 1.2.5 1.2 1.2v6.3zM1.8 13.5h12.4" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linejoin="round"/></svg>',
  bookmark: '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M4 2.2h8v11.6L8 10.9l-4 2.9z" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linejoin="round"/></svg>',
  visited: '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><circle cx="8" cy="8" r="5.8" stroke="currentColor" stroke-width="1.3" fill="none"/><path d="M8 4.8V8l2.3 1.5" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  archive: '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M1.8 3h12.4v3H1.8zM2.8 6v7h10.4V6M6.3 8.6h3.4" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  previous: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3.5 3v10" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M13 3.6v8.8a.5.5 0 0 1-.8.4L5.9 8.4a.5.5 0 0 1 0-.8l6.3-4.4a.5.5 0 0 1 .8.4Z" fill="currentColor"/></svg>',
  next: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M12.5 3v10" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M3 3.6v8.8a.5.5 0 0 0 .8.4l6.3-4.4a.5.5 0 0 0 0-.8L3.8 3.2a.5.5 0 0 0-.8.4Z" fill="currentColor"/></svg>',
  play: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M4.5 2.9v10.2a.6.6 0 0 0 .9.5l8-5.1a.6.6 0 0 0 0-1L5.4 2.4a.6.6 0 0 0-.9.5Z" fill="currentColor"/></svg>',
  pause: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><rect x="3.8" y="2.8" width="3" height="10.4" rx=".8" fill="currentColor"/><rect x="9.2" y="2.8" width="3" height="10.4" rx=".8" fill="currentColor"/></svg>',
  back: '<svg class="mirror" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M10 3.5 5.5 8l4.5 4.5" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  folder: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M1.8 4.2c0-.6.5-1 1-1h3.4l1.4 1.6h5.6c.6 0 1 .4 1 1v6.4c0 .6-.4 1-1 1H2.8c-.5 0-1-.4-1-1z" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linejoin="round"/></svg>',
  goto: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M9 2.5h4.5V7M13.5 2.5 7.5 8.5M11.5 9.5v3a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  rename: '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M10.6 2.4 13.6 5.4 5.5 13.5H2.5v-3zM9 4l3 3" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  title: '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M3 4.5v-1.5h10v1.5M8 3v10M6 13h4" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  jump: '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="2" stroke="currentColor" stroke-width="1.3" fill="none"/><path d="M5.6 10.6 8 5.2l2.4 5.4M6.5 8.7h3" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  unseen: '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><circle cx="8" cy="8" r="5.6" stroke="currentColor" stroke-width="1.3" fill="none"/><circle cx="8" cy="8" r="2.4" fill="currentColor"/></svg>',
  // a workspace moved along its row of buttons, a tab along its workspace's list (as they point on screen, also right to left)
  arrowLeft: '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M13 8H3.5M7.5 4 3.5 8l4 4" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  arrowRight: '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M3 8h9.5M8.5 4l4 4-4 4" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  arrowUp: '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M8 13V3.5M4 7.5l4-4 4 4" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  arrowDown: '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M8 3v9.5M4 8.5l4 4 4-4" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  // the command palette's
  plus: '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M8 2.5v11M2.5 8h11" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
  globe: '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><circle cx="8" cy="8" r="5.8" stroke="currentColor" stroke-width="1.3" fill="none"/><path d="M2.2 8h11.6M8 2.2c1.8 1.7 2.6 3.6 2.6 5.8S9.8 12.1 8 13.8C6.2 12.1 5.4 10.2 5.4 8S6.2 3.9 8 2.2Z" stroke="currentColor" stroke-width="1.2" fill="none"/></svg>',
  bolt: '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M9 1.8 3.5 9h4l-1 5.2L12.5 7h-4z" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linejoin="round"/></svg>',
  sparkle: '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M7 2.5c.5 3 1.5 4 4.5 4.5-3 .5-4 1.5-4.5 4.5-.5-3-1.5-4-4.5-4.5 3-.5 4-1.5 4.5-4.5ZM12.5 10.5c.2 1.2.8 1.8 2 2-1.2.2-1.8.8-2 2-.2-1.2-.8-1.8-2-2 1.2-.2 1.8-.8 2-2Z" stroke="currentColor" stroke-width="1.2" fill="none" stroke-linejoin="round"/></svg>',
  calculator: '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><rect x="3" y="1.8" width="10" height="12.4" rx="1.5" stroke="currentColor" stroke-width="1.3" fill="none"/><path d="M5.3 4.5h5.4M5.5 8h1M9.5 8h1M5.5 11h1M9.5 11h1" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
  incognito: '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M2 7.5h12M4 7.5l1.3-4.3h5.4L12 7.5" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linejoin="round" stroke-linecap="round"/><circle cx="5" cy="11" r="1.9" stroke="currentColor" stroke-width="1.3" fill="none"/><circle cx="11" cy="11" r="1.9" stroke="currentColor" stroke-width="1.3" fill="none"/><path d="M6.9 11h2.2" stroke="currentColor" stroke-width="1.3"/></svg>',
  gear: '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><circle cx="8" cy="8" r="2.3" stroke="currentColor" stroke-width="1.3" fill="none"/><path d="M8 1.8v2M8 12.2v2M1.8 8h2M12.2 8h2M3.6 3.6l1.4 1.4M11 11l1.4 1.4M3.6 12.4 5 11M11 5l1.4-1.4" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>',
  puzzle: '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M3 5.5h2.2a1.6 1.6 0 1 1 3 0H10.5v2.3a1.6 1.6 0 1 1 0 3V13H3z" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linejoin="round"/></svg>',
  keyboard: '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><rect x="1.5" y="4" width="13" height="8.5" rx="1.5" stroke="currentColor" stroke-width="1.3" fill="none"/><path d="M4 6.8h.5M6.5 6.8h.5M9 6.8h.5M11.5 6.8h.5M5 10h6" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>',
  download: '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M8 2.5v7.5M4.8 7 8 10.2 11.2 7M3 13.2h10" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  trash: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M2.8 4.2h10.4M6.2 4.2V2.8h3.6v1.4M4.2 4.2l.7 9h6.2l.7-9M6.7 6.6v4.4M9.3 6.6v4.4" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  eraser: '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M9.6 2.8 13.2 6.4 7.4 12.2H4.6L2.8 10.4zM6.2 6.2l3.6 3.6M7.4 13.2h6" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linejoin="round" stroke-linecap="round"/></svg>',
  key: '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><circle cx="5" cy="8" r="2.8" stroke="currentColor" stroke-width="1.3" fill="none"/><path d="M7.8 8H14M11.5 8v2.2M13.5 8v1.6" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>',
  zoom: '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><circle cx="7" cy="7" r="4.5" stroke="currentColor" stroke-width="1.4" fill="none"/><path d="M10.5 10.5 14 14" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
  zoomIn: '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><circle cx="7" cy="7" r="4.5" stroke="currentColor" stroke-width="1.4" fill="none"/><path d="M10.5 10.5 14 14M7 5v4M5 7h4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
  zoomOut: '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><circle cx="7" cy="7" r="4.5" stroke="currentColor" stroke-width="1.4" fill="none"/><path d="M10.5 10.5 14 14M5 7h4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
  expand: '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  sun: '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><circle cx="8" cy="8" r="2.8" stroke="currentColor" stroke-width="1.3" fill="none"/><path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M3.4 12.6l1.1-1.1M11.5 4.5l1.1-1.1" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>',
  // Settings' categories
  brush: '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M13.6 2.4c-1.6.4-4.6 3-6.3 5.2l1.1 1.1c2.2-1.7 4.8-4.7 5.2-6.3ZM6.4 8.6c-1.5 0-2.6 1.1-2.6 2.5 0 .9-.6 1.6-1.4 1.9 2.6 1.3 5.5.2 5.4-2.4z" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linejoin="round"/></svg>',
  cards: '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><rect x="2" y="2.5" width="5" height="4.5" rx="1" stroke="currentColor" stroke-width="1.3" fill="none"/><rect x="9" y="2.5" width="5" height="4.5" rx="1" stroke="currentColor" stroke-width="1.3" fill="none"/><rect x="2" y="9" width="5" height="4.5" rx="1" stroke="currentColor" stroke-width="1.3" fill="none"/><rect x="9" y="9" width="5" height="4.5" rx="1" stroke="currentColor" stroke-width="1.3" fill="none"/></svg>',
  sort: '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M5 2.5v11M2.8 11.2 5 13.5l2.2-2.3M11 13.5v-11M8.8 4.8 11 2.5l2.2 2.3" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  // the media downloader's: the kinds, its filters, Deep search and recording
  mediaVideo: '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><rect x="1.8" y="3.5" width="12.4" height="9" rx="1.5" stroke="currentColor" stroke-width="1.3" fill="none"/><path d="M6.6 6v4l3.4-2z" fill="currentColor"/></svg>',
  mediaAudio: '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M6 12V3.5l7-1.3v8.3" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linejoin="round"/><circle cx="4.3" cy="12" r="1.8" stroke="currentColor" stroke-width="1.3" fill="none"/><circle cx="11.3" cy="10.5" r="1.8" stroke="currentColor" stroke-width="1.3" fill="none"/></svg>',
  mediaImage: '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><rect x="1.8" y="2.8" width="12.4" height="10.4" rx="1.5" stroke="currentColor" stroke-width="1.3" fill="none"/><circle cx="5.6" cy="6.3" r="1.2" fill="currentColor"/><path d="m2.5 12 3.8-3.6 2.4 2.2 2-1.8 2.8 2.6" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linejoin="round"/></svg>',
  mediaSubtitle: '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><rect x="1.8" y="3" width="12.4" height="10" rx="1.5" stroke="currentColor" stroke-width="1.3" fill="none"/><path d="M4.5 8.5h3M9.3 8.5h2.2M4.5 10.6h7" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>',
  filter: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M2.5 3.2h11L9.2 8.4v4.4L6.8 11.6V8.4z" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linejoin="round"/></svg>',
  radar: '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><circle cx="8" cy="8" r="5.8" stroke="currentColor" stroke-width="1.3" fill="none"/><circle cx="8" cy="8" r="2.8" stroke="currentColor" stroke-width="1.3" fill="none"/><path d="M8 8l3.8-3.8" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><circle cx="8" cy="8" r="1" fill="currentColor"/></svg>',
  record: '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><circle cx="8" cy="8" r="5.8" stroke="currentColor" stroke-width="1.3" fill="none"/><circle cx="8" cy="8" r="3" fill="currentColor"/></svg>',
  // a page's highlights (the Highlights dialog, the mark on a card)
  highlight: '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M10.2 2.3l3.5 3.5-6.4 6.4H3.8V8.7z" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linejoin="round"/><path d="M8.4 4.1l3.5 3.5M2.5 14h7" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linecap="round"/></svg>',
};

// ---------------------------------------------------------------- helpers
const urlOf = (tab) => (tab && (tab.url || tab.pendingUrl)) || '';
// A page's icon: Chrome's favicon service; in Firefox, the one the background kept for its site (utils/favicons.js),
// else a plain globe.
const FALLBACK_FAVICON = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none" stroke="#8d98ab" stroke-width="1.2"><circle cx="8" cy="8" r="6.4"/><path d="M1.6 8h12.8M8 1.6c1.9 1.8 2.9 4 2.9 6.4S9.9 12.6 8 14.4C6.1 12.6 5.1 10.4 5.1 8S6.1 3.4 8 1.6z"/></svg>');
const favicon = (url) => (IS_FIREFOX ? state.favicons[faviconHost(url)] || FALLBACK_FAVICON : chrome.runtime.getURL('/_favicon/') + '?pageUrl=' + encodeURIComponent(url) + '&size=32');
function hostOf(url) {
  try { const parsedUrl = new URL(url); return parsedUrl.host || parsedUrl.protocol.replace(':', ''); } catch { return ''; }
}
function makeElement(tag, className, text, testid) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined && text !== null) element.textContent = text;
  if (testid) element.dataset.testid = testid; // what the tests select elements by (tests/: never by class, id or role)
  return element;
}
// An icon (ICON markup) as nodes: parsed once per icon, then cloned. A redraw draws thousands of them, and
// parsing the SVG text for each one (innerHTML) was most of a card's cost.
const svgTemplates = new Map();
function svgOf(markup) {
  let template = svgTemplates.get(markup);
  if (!template) { template = document.createElement('template'); template.innerHTML = markup; svgTemplates.set(markup, template); }
  return template.content.cloneNode(true);
}

// ------------------------------------------------------------------- data
// What the cards need, all read at once (each read is a round trip to Chrome's storage). "Recently
// closed" and starred pages that aren't open come after the first draw: loadExtras().
// `prefs`: already read (at boot), so the tabs are asked for at once. `previews: false` leaves the previews
// out (state.pvPending): at boot only the first cards' are read before the first draw (loadPreviews).
const PREFERENCES_FALLBACK = {
  lang: 'auto', cardSize: 'default', allWindows: false, theme: 'system', pinnedFirst: true, showClosed: true, showSnoozed: true, showGroups: true, groupWrap: false,
  showAge: true, ownWindow: false, titleLines: 2, searchHistory: true, searchBookmarks: true, lite: false, iconTips: 0,
  searchPages: true, searchArchive: true, searchClosed: true, searchLimit: 14, showSiteTags: true,
  markUpdated: true, markUnseen: true, learnSearch: true, autoSleep: 0, autoArchive: 0, noDuplicates: false,
  workspaceWindow: 'current', workspaceJoin: 'join', workspaceLeave: 'keep', workspaceLazy: true, workspaceFollow: true, showWorkspaceTags: true,
  pageKeys: true, browserMenus: true, animations: true, showNumbers: true, showPlayer: true, showWindowList: true,
  cardButtons: 'hover', cardPicture: 'shot', pictureHeight: 'tall', cardSpacing: 'comfortable', textSize: 'normal', showHost: 'auto',
  showFavicons: true, showTags: true, showNotePreview: true, showUsedTime: false, showGroupEdge: true, dimAsleep: true,
  paletteTheme: 'match', palettePosition: 'top', paletteWidth: 'normal', paletteDensity: 'comfortable', paletteIcons: true, paletteSubtitles: true, paletteFooter: true,
  paletteGrouping: true, paletteNumbers: true, paletteHints: true, paletteShowRecent: true, paletteRemember: false, paletteScope: 'all', paletteWebKeywords: true, palettePinned: [], paletteKeys: {},
  highlightToolbar: true,
};
// Settings -> Lite mode: each card shows its page's icon, never a screenshot (none are read, or taken), and
// nothing animates. For slow computers and windows with hundreds of tabs.
const isLite = () => preference('lite') === true;
const readPreviews = (urls) => (isLite() ? Promise.resolve({}) : getPreviews(urls));
// Settings -> Cards -> Picture: the cards show their pages' screenshots; with the site's icon, or no picture, none is read
// for them (nor offered to be taken), as in Lite mode. The history, bookmarks and archive keep theirs (readPreviews).
const showsShots = (preferences = state.preferences || PREFERENCES_FALLBACK) => preferences.lite !== true && preferences.cardPicture === 'shot';
const readCardPreviews = (urls) => (showsShots() ? getPreviews(urls) : Promise.resolve({}));
// By recent use (`mru`: tab ids, most recent first), the current tab first of all; then by window and position.
function sortByUse(tabs, mru) {
  const rank = new Map(mru.map((id, i) => [id, i]));
  const rankOf = (tab) => (tab.id === CONTEXT.sourceTab ? -1 : rank.has(tab.id) ? rank.get(tab.id) : Infinity);
  const inSourceWindow = (tab) => (tab.windowId === CONTEXT.sourceWindow ? 0 : 1);
  return tabs.sort((firstTab, secondTab) => rankOf(firstTab) - rankOf(secondTab) || inSourceWindow(firstTab) - inSourceWindow(secondTab) || firstTab.windowId - secondTab.windowId || firstTab.index - secondTab.index);
}

async function load(preferences = null, { previews = true } = {}) {
  const windowNamesRead = getWindowNames().catch(() => ({}));
  const preferencesRead = preferences ? Promise.resolve(preferences) : getPreferences().catch(() => PREFERENCES_FALLBACK);
  // (alongside: tabs not visited yet, the names given to tabs, how many highlights pages have)
  const marksRead = Promise.all([getUnseen().catch(() => ({})), getTitles().catch(() => ({})), getHighlights().then(highlightCounts).catch(() => ({}))]);
  const workspacesRead = getWorkspaces().catch(() => ({ list: [], current: null, last: null }));
  // This window's tabs show, or all windows' (Settings). Only this window's: the others' too while there are workspaces, to
  // know which are open, and where; asked for in the same question when a small read says there are (haveWorkspaces), not
  // once the workspaces (big: all their tabs) have been read. Only when it can't say (or says none), after those, if there are.
  const workspacesKnown = haveWorkspaces().catch(() => null);
  const everyWindow = preferencesRead.then((read) => !!read.allWindows || workspacesKnown.then((known) => known === true));
  const tabsRead = everyWindow.then((every) => chrome.tabs.query(every ? { windowType: 'normal' } : { windowId: CONTEXT.sourceWindow }));
  const shownRead = Promise.all([tabsRead, preferencesRead]).then(([all, read]) => {
    if (read.allWindows) return all;
    const own = all.filter((tab) => tab.windowId === CONTEXT.sourceWindow);
    return own.length ? own : chrome.tabs.query({ windowId: CONTEXT.sourceWindow }); // (not a normal window: asked on its own)
  });
  const othersRead = Promise.all([tabsRead, preferencesRead, everyWindow]).then(async ([all, read, every]) => {
    if (read.allWindows) return [];
    if (every) return all;
    return (await workspacesRead).list.length ? chrome.tabs.query({ windowType: 'normal' }) : [];
  }).catch(() => []);
  const [allTabs, mru, slept, , noCapture, stars, view, notes, byUrl, browserWindows, snoozed, woken, groups, group, , changed, workspaces, workspaceTabs] = await Promise.all([
    shownRead,
    getMru(),
    getSlept().catch(() => []),
    preferencesRead,
    getNoCapture().catch(() => new Set()),
    getStars().catch(() => ({})),
    getView().catch(() => null),
    getNotes().catch(() => ({})),
    previews ? Promise.all([shownRead, preferencesRead]).then(([all, read]) => (showsShots({ ...PREFERENCES_FALLBACK, ...read }) ? getPreviews(all.map(urlOf)) : {})).catch(() => ({})) : {}, // previews are stored by URL
    chrome.windows.getAll({ windowTypes: ['normal'] }).catch(() => []),
    getSnoozed().catch(() => []),
    getWoken().catch(() => ({})),
    chrome.tabGroups ? chrome.tabGroups.query({}).catch(() => []) : [],
    getGroup().catch(() => null),
    IS_FIREFOX ? getFavicons().catch(() => ({})).then((favicons) => { state.favicons = favicons; }) : null, // (Firefox: the sites' icons)
    getChanged().catch(() => ({})),
    workspacesRead,
    getWorkspaceTabs().catch(() => ({})),
  ]);
  state.changed = changed;
  [state.unseen, state.titles, state.highlightCounts] = await marksRead;
  takeWorkspaces(workspaces);
  state.workspaceTabs = workspaceTabs;
  state.workspaceOthers = workspaces.list.length ? sortByUse((await othersRead).filter((tab) => tab.windowId !== CONTEXT.sourceWindow && !tab.incognito && !isOwnUrl(urlOf(tab))), mru) : [];
  preferences = { ...PREFERENCES_FALLBACK, ...(await preferencesRead) };
  state.groups = new Map(groups.map((tabGroup) => [tabGroup.id, tabGroup]));
  // Inside a group that is gone (its last tab closed, or ungrouped): out of it for good.
  state.group = group !== null && state.groups.has(group) && group !== state.leftGroup ? group : null;
  if (group !== null && state.group === null) setGroup(null).catch(() => {});
  state.preferences = preferences;
  state.woken = woken;
  state.cardSize = preferences.cardSize;
  applyLines();
  state.allWindows = preferences.allWindows;
  state.otherWindows = browserWindows.filter((browserWindow) => browserWindow.id !== CONTEXT.sourceWindow && !browserWindow.incognito).map((browserWindow) => browserWindow.id);
  state.snoozed = snoozed;
  state.slept = new Set(slept);
  state.noCapture = noCapture;
  state.stars = stars;
  state.notes = notes;
  if (view) {
    state.sort = view.sort;
    state.collapsed = new Set(view.collapsed);
  }
  // This window, or all of them (Settings); Windowful tabs' own pages left out.
  const tabs = sortByUse(allTabs.filter((tab) => !isOwnUrl(urlOf(tab))), mru);
  state.tabs = tabs;

  // Hand each tab the preview for its current URL. The tabs of each address are kept, for a preview saved
  // while the switcher is open (listen(): storage.onChanged).
  state.previews = {};
  state.urlTabs = new Map();
  for (const tab of tabs) {
    const key = normalizeUrl(urlOf(tab));
    const preview = byUrl[key];
    if (preview) state.previews[tab.id] = preview;
    if (!state.urlTabs.has(key)) state.urlTabs.set(key, []);
    state.urlTabs.get(key).push(tab.id);
  }
  state.previewPending = new Set(previews || !showsShots() ? [] : tabs.map((tab) => tab.id)); // (none to read without screenshots)
  elsewhereAsked = new Set();
  await elsewherePreviews(previews);

  // Windows in "most recently used" order, the current one first, each by its name (windowLabel).
  state.windowNames = windowNamesOf(await windowNamesRead);
  const order = [CONTEXT.sourceWindow];
  for (const tab of tabs) if (!order.includes(tab.windowId)) order.push(tab.windowId);
  state.windows = order
    .map((id) => {
      const windowTabs = tabs.filter((tab) => tab.windowId === id);
      const active = windowTabs.find((tab) => tab.active) || windowTabs[0];
      return {
        id,
        label: windowLabel(id),
        count: windowTabs.length,
        activeTitle: active ? tabTitle(active) : '',
        activeId: active ? active.id : null,
        activeUrl: active ? urlOf(active) : '',
      };
    })
    .filter((windowEntry) => windowEntry.count > 0);
}
// The previews of these tabs (of those still pending), read in one go. A preview saved meanwhile (storage.onChanged) is newer: kept.
async function loadPreviews(tabs) {
  tabs = tabs.filter((x) => state.previewPending.has(x.id));
  if (!tabs.length) return [];
  const byUrl = await readCardPreviews(tabs.map(urlOf)).catch(() => ({}));
  for (const x of tabs) {
    state.previewPending.delete(x.id);
    const preview = byUrl[normalizeUrl(urlOf(x))];
    if (preview && !state.previews[x.id]) state.previews[x.id] = preview;
  }
  return tabs.map((x) => x.id);
}
// The tabs in the other windows of the workspace shown (only this window's show, Settings: its view shows these too, derive).
function elsewhereTabs() {
  const workspace = state.workspaceOthers.length ? currentWorkspace() : null;
  if (!workspace) return NONE;
  const membership = workspaceMembership();
  return state.workspaceOthers.filter((tab) => membership.has(tab, workspace.id));
}
// Their previews, as this window's tabs': read now (`now`), else after the first draw (state.previewPending: loadPreviews),
// once each per load; their addresses kept with the others', for a preview saved while the switcher is open. Resolves to
// the ids of the tabs whose previews were read.
let elsewhereAsked = new Set(); // tab ids whose previews were asked for since load()
function elsewherePreviews(now) {
  const tabs = elsewhereTabs().filter((tab) => !elsewhereAsked.has(tab.id));
  for (const tab of tabs) {
    elsewhereAsked.add(tab.id);
    const key = normalizeUrl(urlOf(tab));
    if (!state.urlTabs.has(key)) state.urlTabs.set(key, []);
    state.urlTabs.get(key).push(tab.id);
    if (showsShots()) state.previewPending.add(tab.id);
  }
  return now ? loadPreviews(tabs) : Promise.resolve([]);
}
const elsewherePreviewsLater = () => elsewherePreviews(true).then((ids) => { if (ids.length && !state.done) drawLater(ids); }, () => {});
// What the first draw shows a preview for: the cards that fit on the screen (previewBatch), the selected one,
// the current tab (healthCheck looks at its preview) and each window's picture in the window list. The rest
// follow right after.
const FIRST_PREVIEWS = 32; // when the window's size isn't known
// How many cards fit on the screen at the chosen card size: the columns as cardWidth works them out, the rows
// from the height below the header (a card is its 16:10 picture, or 16:7, plus its header; a row without one), plus one row more.
function previewBatch(width = window.innerWidth, height = window.innerHeight) {
  if (!(width > 0 && height > 0)) return FIRST_PREVIEWS;
  const availableWidth = Math.max(0, width - 88 - (state.windows.length > 1 ? 220 : 0)); // the side paddings, the window list
  const { columns, width: columnWidth } = gridColumns(availableWidth);
  const cardHeight = rowCards() ? 40 : columnWidth * (preference('pictureHeight') === 'short' ? 7 : 10) / 16 + 50 + (preference('cardButtons') === 'always' ? 36 : 0); // (and its row of buttons)
  const rows = Math.ceil(Math.max(0, height - 130) / (cardHeight + (preference('cardSpacing') === 'compact' ? 8 : 16))) + 1; // (the .grid row gap)
  return Math.max(columns, Math.min(120, columns * rows));
}
function firstShown() {
  const out = new Set(state.entries.slice(0, previewBatch()).flatMap((entry) => (entry.kind === 'tab' ? [entry.tab] : entry.kind === 'group' ? entry.tabs.slice(0, 4) : [])));
  const currentEntry = state.entries[state.selected];
  if (currentEntry && currentEntry.kind === 'tab') out.add(currentEntry.tab);
  const tabIds = new Set([CONTEXT.sourceTab, ...state.windows.map((windowEntry) => windowEntry.activeId)]);
  for (const x of state.tabs) if (tabIds.has(x.id)) out.add(x);
  return [...out];
}

async function loadExtras() {
  const archivedPromise = loadArchived(); // archived pages are left out of "Recently closed": loadClosed waits for it
  await Promise.all([archivedPromise, loadClosed(archivedPromise), loadStarPreviews(), loadSnoozePreviews(), loadMediaPreviews(), loadMemberPreviews()]);
}
async function loadSnoozePreviews() {
  state.snoozePreviews = await readCardPreviews(state.snoozed.map((x) => x.url)).catch(() => ({}));
}

// Previews of starred pages that no tab has open (shown under the Starred filter).
async function loadStarPreviews() {
  const open = new Set(state.tabs.map((tab) => normalizeUrl(urlOf(tab))));
  const urls = Object.entries(state.stars).filter(([key]) => !open.has(key)).map(([, starEntry]) => starEntry.u).slice(0, LIMITS.CLOSED_PREVIEW_LOOKUP);
  state.starPreviews = await readCardPreviews(urls).catch(() => ({}));
}

// "Recently closed" merges Chrome's list (only the last 25, restores a tab with
// its history) with our own 7-day log (survives Chrome's cap and restarts).
const hashOf = (text) => { let x = 5381; for (let i = 0; i < text.length; i++) x = ((x << 5) + x + text.charCodeAt(i)) | 0; return (x >>> 0).toString(36); };

// `before`: a read to wait for before using state.archived (loadExtras reads the archive alongside).
async function loadClosed(before) {
  const [sessions, closedLog, hidden] = await Promise.all([
    (async () => { try { return await chrome.sessions.getRecentlyClosed({ maxResults: 25 }); } catch { return []; } })(),
    getClosedLog().catch(() => []),
    getClosedHidden().catch(() => ({})),
    Promise.resolve(before).catch(() => {}),
  ]);
  state.closedHidden = hidden;
  const now = Date.now();
  const stamp = closedTime; // 0 = no time given (e.g. some closed windows)
  const rank = (closedEntry) => closedEntry.timestamp || now;                                         // ...which we treat as "just now" for sorting

  const items = [];
  const covered = new Set(); // pages inside a closed window that Chrome still lists as one "Window" card
  // Closed by archiving or snoozing: listed in the archive or under "Snoozed", not here (in Chrome's list either).
  const elsewhere = new Set([...(state.archived || []), ...state.snoozed].map((x) => normalizeUrl(x.url)));
  for (const session of sessions) {
    if (session.tab) {
      const url = urlOf(session.tab);
      if (!isWorthReopening(url) || elsewhere.has(normalizeUrl(url))) continue;
      items.push({ id: 's' + session.tab.sessionId, kind: 'tab', url, title: session.tab.title || '', timestamp: stamp(session), count: 1, session, fields: [[session.tab.title, url]] });
    } else if (session.window && session.window.tabs && session.window.tabs.length) {
      const tabs = session.window.tabs;
      tabs.forEach((tab) => covered.add(normalizeUrl(urlOf(tab))));
      items.push({
        id: 's' + session.window.sessionId, kind: 'window', url: urlOf(tabs[0]), title: translate('closedWindow', { tabs: translate('tabs', { count: tabs.length }) }),
        timestamp: stamp(session), count: tabs.length, session, fields: tabs.map((tab) => [tab.title, urlOf(tab)]),
      });
    }
  }
  const open = new Set(state.tabs.map((tab) => normalizeUrl(urlOf(tab))));
  elsewhere.forEach((key) => open.add(key));
  for (const logEntry of closedLog) {
    const key = normalizeUrl(logEntry.url);
    // Already open again, or part of a closed window shown as one card: skip.
    if (!isWorthReopening(logEntry.url) || covered.has(key) || open.has(key)) continue;
    items.push({ id: 'l' + logEntry.closedAt + hashOf(logEntry.url), kind: 'tab', url: logEntry.url, title: logEntry.title, timestamp: logEntry.closedAt, count: 1, session: null, fields: [[logEntry.title, logEntry.url]], group: cleanGroup(logEntry.group) });
  }

  // One entry per page: the most recent wins; within 5 s it's the same closing, so keep Chrome's (restores history).
  const best = new Map();
  for (const it of items) {
    if (it.kind === 'window') continue;
    const key = normalizeUrl(it.url) || it.url;
    const existingItem = best.get(key);
    const rankDifference = existingItem ? rank(it) - rank(existingItem) : 1;
    if (!existingItem || rankDifference > 5000 || (rankDifference >= -5000 && it.session)) best.set(key, it);
  }
  // Removed from the list (closedRemove): what was closed by then under that key stays out (one with no time, always).
  const shows = (it) => { const at = hidden[closedKey(it)]; return !at || (it.timestamp > 0 && it.timestamp > at); };
  const merged = [...items.filter((it) => it.kind === 'window'), ...best.values()].filter(shows).sort((firstItem, secondItem) => rank(secondItem) - rank(firstItem));

  const previews = await readCardPreviews(merged.slice(0, LIMITS.CLOSED_PREVIEW_LOOKUP).map((it) => it.url));
  for (const it of merged) it.preview = previews[normalizeUrl(it.url)] || null;
  state.closed = merged;
}

// What the "Recently closed" section shows. Normally the last few hours, a few
// entries, few whole windows; while searching, anything from the last 7 days.
// "Show more" (state.closedMore) reaches as far as a search does.
// `site`: what a search's "site:" keeps (utils/query.js).
function closedFor(query, site = '') {
  if (query || site) return state.closed.filter((closedItem) => closedItem.fields.some(([title, url]) => pageMatches(query, site, title, url, 'closed'))).slice(0, LIMITS.RECENTLY_CLOSED_SEARCH);
  if (state.closedMore) return state.closed.slice(0, LIMITS.RECENTLY_CLOSED_SEARCH);
  const cutoff = Date.now() - LIMITS.RECENTLY_CLOSED_MAX_AGE_SECONDS * 1000;
  let windows = 0;
  return state.closed
    .filter((closedItem) => !closedItem.timestamp || closedItem.timestamp >= cutoff)
    .filter((closedItem) => closedItem.kind !== 'window' || ++windows <= LIMITS.RECENTLY_CLOSED_WINDOWS)
    .slice(0, LIMITS.RECENTLY_CLOSED);
}

// ------------------------------------------------------------ derive/filter
// Typo-tolerant search. Every word typed must be found in one of the fields (title, address, note), in one
// of these ways, best first: at the start of a word (5), as initials ("pr" in "Pull request", 4),
// anywhere (3), as letters in order within a word that starts the same ("gh" in "GitHub", 2), or with a
// typo (1): one letter wrong, missing, extra or swapped, two in words of 8+ letters; not in words with
// digits ("v2", "42"), which are meant as typed. The words' scores add up: 0 = no match. While
// searching, the best matches come first. Scores are remembered (per field, and typo checks per pair of
// words), so each keystroke only works out what the newest letters change.
const fieldIndex = new Map(); // text -> { text, words, initials, scores } (titles and addresses repeat on every keystroke)
// Words are compared folded (utils/page-text.js fold: lower case without accents, letter for letter), as Greek, French
// or German are often typed without their accents.
function makeField(text) {
  const lower = fold(text);
  const words = lower.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return { text: lower, words, initials: words.map((word) => word[0]).join(''), scores: new Map() };
}
// A text as a field, or a field made already (keptField) as it is.
function fieldOf(text) {
  if (text && typeof text === 'object') return text;
  let x = fieldIndex.get(text);
  if (!x) {
    x = makeField(text);
    if (fieldIndex.size > 50000) fieldIndex.clear(); // big enough for all of history and the bookmarks
    fieldIndex.set(text, x);
  }
  return x;
}
// A text as a field, made now and kept by whoever keeps it (a workspace's closed tabs: closedMemberList), not in fieldIndex,
// where 40 x 300 of them would crowd out the pages looked up there; '' for no text. The search's functions take it as a text.
const keptField = (text) => (text ? makeField(text) : '');
// Edit distance with swaps (optimal string alignment), giving up once it is over `max`.
function typoDistance(firstWord, secondWord, maxDistance) {
  if (Math.abs(firstWord.length - secondWord.length) > maxDistance) return maxDistance + 1;
  let previousPreviousRow = null, previousRow = Array.from({ length: secondWord.length + 1 }, (_, j) => j);
  for (let i = 1; i <= firstWord.length; i++) {
    const currentRow = [i];
    let low = i;
    for (let j = 1; j <= secondWord.length; j++) {
      let value = Math.min(previousRow[j] + 1, currentRow[j - 1] + 1, previousRow[j - 1] + (firstWord[i - 1] === secondWord[j - 1] ? 0 : 1));
      if (previousPreviousRow && i > 1 && j > 1 && firstWord[i - 1] === secondWord[j - 2] && firstWord[i - 2] === secondWord[j - 1]) value = Math.min(value, previousPreviousRow[j - 2] + 1);
      currentRow.push(value);
      low = Math.min(low, value);
    }
    if (low > maxDistance) return maxDistance + 1;
    previousPreviousRow = previousRow;
    previousRow = currentRow;
  }
  return previousRow[secondWord.length];
}
// Is `word` (a word of a title or address) within a typo of the typed word `w`: the whole word, or its start
// (a word still being typed)? The same words turn up in thousands of titles, so each pair is worked out once.
const typoMemo = new Map(); // typed word -> Map(word -> boolean)
function typoNear(typedWord, word) {
  let wordCache = typoMemo.get(typedWord);
  if (!wordCache) { if (typoMemo.size > 40) typoMemo.clear(); typoMemo.set(typedWord, (wordCache = new Map())); }
  let ok = wordCache.get(word);
  if (ok === undefined) {
    const maxDistance = typedWord.length >= 8 ? 2 : 1;
    ok = [word, word.slice(0, typedWord.length), word.slice(0, typedWord.length + 1)].some((y) => y.length >= typedWord.length - maxDistance && typoDistance(typedWord, y, maxDistance) <= maxDistance);
    wordCache.set(word, ok);
  }
  return ok;
}
const inOrder = (typedWord, word) => { let i = 0; for (const character of word) if (character === typedWord[i] && ++i === typedWord.length) return true; return false; };
// One typed word against one field, remembered on the field: on the next keystroke only the word being typed is new.
function wordScore(typedWord, field) {
  let score = field.scores.get(typedWord);
  if (score === undefined) {
    score = scoreWord(typedWord, field);
    if (field.scores.size > 16) field.scores.clear();
    field.scores.set(typedWord, score);
  }
  return score;
}
function scoreWord(typedWord, field) {
  if (field.words.some((x) => x.startsWith(typedWord))) return 5;
  if (typedWord.length >= 2 && field.initials.includes(typedWord)) return 4;
  if (field.text.includes(typedWord)) return 3;
  if (typedWord.length >= 2 && field.words.some((x) => x[0] === typedWord[0] && inOrder(typedWord, x))) return 2;
  if (typedWord.length >= 4 && !/\d/.test(typedWord) && field.words.some((x) => typoNear(typedWord, x))) return 1;
  // Punctuation inside a typed word ("don't", "my_repo"): the page's words are split at it, so are these; each part
  // must be found, and the weakest counts.
  const parts = typedWord.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  if (parts.length && parts.join('') !== typedWord) {
    const partScores = parts.map((part) => scoreWord(part, field));
    if (partScores.every((partScore) => partScore > 0)) return Math.min(...partScores);
  }
  return 0;
}
// A field may be a page's state ({ status, words }: statusField): its words count only as typed, from their start (three
// letters or more), never as a typo, so "plain" doesn't find the tabs that are "playing". (A keystroke scores thousands of
// pages: each field is looked at as it is, no list of them is made.)
function searchScore(query, ...fields) {
  let total = 0;
  for (const typedWord of queryWords(query)) {
    let best = 0;
    for (const field of fields) if (field && field.status === undefined) best = Math.max(best, wordScore(typedWord, fieldOf(field)));
    if (!best && typedWord.length >= 3 && fields.some((field) => field && field.status !== undefined && field.words.some((statusWord) => statusWord.startsWith(typedWord)))) best = 1;
    if (!best) return 0;
    total += best;
  }
  return total;
}
const matches = (query, ...fields) => searchScore(query, ...fields) > 0;
// What a page is, in words the searches find it by, in the page's language and in English (as the palette's actions
// are): pinned, asleep, playing, muted, starred, with a note, in a group, and where it is (closed, archived, snoozed,
// bookmarked, in the history). One more field to search: "pinned youtube" finds the pinned YouTube tabs, "asleep" the
// sleeping ones. (No word for "open": every tab is.)
const STATUS = {
  pinned: { label: 'statusPinned' }, asleep: { label: 'statusAsleep' }, playing: { label: 'statusPlaying' }, muted: { label: 'statusMuted' },
  starred: { label: 'statusStarred' }, note: { label: 'statusNote' }, grouped: { label: 'statusGrouped' }, closed: { label: 'statusClosed' },
  archived: { label: 'statusArchived' }, snoozed: { label: 'statusSnoozed' }, bookmarked: { label: 'statusBookmarked' }, visited: { label: 'statusVisited' },
  updated: { label: 'statusUpdated' }, unseen: { label: 'statusUnseen' },
};
let statusMemo = { lang: null, words: {} };
function statusText(...kinds) {
  const lang = getLocale();
  if (statusMemo.lang !== lang) statusMemo = { lang, words: {} };
  const word = (statusKey) => (statusMemo.words[statusKey] ??= lang === 'en' ? translate(STATUS[statusKey].label) : translate(STATUS[statusKey].label) + ' ' + inEnglish(() => translate(STATUS[statusKey].label)));
  return kinds.filter(Boolean).map(word).join(' ');
}
// As a field: { status, words } (its words as searchScore compares them), one for each text: thousands of pages share the same
// few, and a keystroke goes through them all.
const statusFields = new Map(); // text -> field
function statusField(status) {
  let field = statusFields.get(status);
  if (!field) { field = { status, words: fold(status).split(/\s+/).filter(Boolean) }; statusFields.set(status, field); }
  return field;
}
const tabStatus = (x) => statusField(statusText(x.pinned && 'pinned', x.discarded && 'asleep', x.audible && 'playing', isMuted(x) && 'muted',
  isStarred(urlOf(x)) && 'starred', noteOf(urlOf(x)) && 'note', x.groupId >= 0 && 'grouped', isUpdated(x) && 'updated', isUnseen(x) && 'unseen'));
const pageStatus = (url, where = null) => statusField(statusText(where, isStarred(url) && 'starred', noteOf(url) && 'note'));
const pageStatusAt = (key, where = null) => statusField(statusText(where, !!state.stars[key] && 'starred', noteAt(key) && 'note')); // (by its address as kept: urlKey)
// Where a tab matched decides its place first: its note (3), then its title (2), then its address (1);
// within each, how well it matched. A field counts if any word typed is found in it.
// A title that starts with what was typed (or with its first word) comes before one that has it elsewhere.
// (The text searched for last is kept folded, with its words: each keystroke asks for them once per page it looks at.)
let lastQuery = { query: null, folded: '', words: [] };
function foldedQuery(query) {
  if (query !== lastQuery.query) { const folded = fold(query); lastQuery = { query, folded, words: folded.split(/\s+/).filter(Boolean) }; }
  return lastQuery;
}
const queryWords = (query) => foldedQuery(query).words;
const fieldHit = (query, text) => !!text && queryWords(query).some((typedWord) => wordScore(typedWord, fieldOf(text)) > 0);
// The same for any page (a closed tab, a bookmark, a visit...): `notes` are its notes, a bookmark's own as well.
function pageTier(query, title, ...notes) {
  if (notes.some((note) => fieldHit(query, note))) return 4;
  const folded = title ? fieldOf(title).text.trim() : '', typed = foldedQuery(query);
  if (folded && (folded.startsWith(typed.folded) || folded.startsWith(typed.words[0]))) return 3;
  return fieldHit(query, title) ? 2 : 1;
}
// A page with a name of its own (Rename…) is found by that name as by its title: where either matched counts.
function namedTier(query, title, url, ...notes) {
  const tier = pageTier(query, title, ...notes), name = customTitle(url);
  return name ? Math.max(tier, pageTier(query, name, ...notes)) : tier;
}
const matchTier = (query, tab) => namedTier(query, tab.title, urlOf(tab), noteOf(urlOf(tab)));
// What a page is on Azure DevOps, GitHub, GitLab, Jira or Wrike (utils/sites.js), as words the search finds it by: its
// kind in this language and in English ("PR", "pull request", "build"), its number, its repository and its project.
// One more field of the open, closed, snoozed and archived pages ("pr 42", "shop build", "4567" find theirs).
// Remembered (as utils/sites.js remembers what an address is, as many: the oldest go first), per language.
const siteFields = new Map(); // language + address -> the words
function siteField(url) {
  const info = siteInfo(url);
  if (!info) return '';
  const memoKey = getLocale() + '|' + url;
  let field = siteFields.get(memoKey);
  if (field === undefined) {
    const kind = info.kind ? [translate('siteKindWords', { kind: info.kind }), inEnglish(() => translate('siteKindWords', { kind: info.kind }))] : [];
    field = [...new Set(kind), info.id, info.repository, info.scopeName].filter(Boolean).join(' ');
    if (siteFields.size >= SITE_ADDRESSES) siteFields.delete(siteFields.keys().next().value);
    siteFields.set(memoKey, field);
  }
  return field;
}
// Its tag ("PR 42", "Build 901", "Repo"), the project and repository in its tooltip (Settings -> Cards -> site tags).
function siteTag(url, className, testid) {
  const info = preference('showSiteTags') ? siteInfo(url) : null;
  if (!info || !info.kind) return null;
  const tag = makeElement('span', className + ' site-tag', translate('siteTag', { kind: info.kind, id: info.id }).trim(), testid);
  tag.dataset.service = info.service;
  tag.title = [info.scopeName, info.repository].filter(Boolean).join(' › ');
  return tag;
}

// The search's words marked in `text` (for the dropdown): where they appear as typed, or, for a word with a
// typo, the word it matched. Built with text nodes and <mark> elements only (page text is never HTML).
function highlight(text, query) {
  const out = document.createDocumentFragment();
  if (!text) return out;
  const lower = fold(text);
  const ranges = [];
  for (const typedWord of queryWords(query)) {
    let found = false;
    for (let i = lower.indexOf(typedWord); i >= 0 && typedWord; i = lower.indexOf(typedWord, i + typedWord.length)) { ranges.push([i, i + typedWord.length]); found = true; }
    if (found || typedWord.length < 4 || /\d/.test(typedWord)) continue;
    const maxDistance = typedWord.length >= 8 ? 2 : 1;
    for (const match of lower.matchAll(/[\p{L}\p{N}]+/gu)) {
      const word = match[0];
      if ([word, word.slice(0, typedWord.length), word.slice(0, typedWord.length + 1)].some((y) => y.length >= typedWord.length - maxDistance && typoDistance(typedWord, y, maxDistance) <= maxDistance)) {
        ranges.push([match.index, match.index + word.length]);
      }
    }
  }
  ranges.sort((firstRange, secondRange) => firstRange[0] - secondRange[0]);
  let at = 0;
  for (const [start, end] of ranges) {
    if (end <= at) continue;
    const from = Math.max(start, at);
    if (from > at) out.append(text.slice(at, from));
    const markElement = document.createElement('mark');
    markElement.dataset.testid = 'search-highlight';
    markElement.className = 'dropdown-mark';
    markElement.textContent = text.slice(from, end);
    out.append(markElement);
    at = end;
  }
  if (at < text.length) out.append(text.slice(at));
  return out;
}
const HIGHLIGHT_TEST_IDS = { 'dropdown-title': 'dropdown-title', 'dropdown-subtitle': 'dropdown-subtitle', 'dropdown-subtitle dropdown-note-line': 'dropdown-note', 'dropdown-subtitle dropdown-page-text': 'dropdown-page-text' };
const highlightSpan = (className, text, query) => { const span = makeElement('span', className, null, HIGHLIGHT_TEST_IDS[className]); span.append(highlight(text, query)); return span; };

const isStarred = (url) => !!state.stars[normalizeUrl(url)];
const siteOf = (url) => hostOf(url).replace(/^www\./, '');
const byTitle = (firstEntry, secondEntry) => (tabTitle(firstEntry.tab) || siteOf(urlOf(firstEntry.tab))).localeCompare(tabTitle(secondEntry.tab) || siteOf(urlOf(secondEntry.tab)), undefined, { sensitivity: 'base', numeric: true });
const windowRank = (tab) => (tab.windowId === CONTEXT.sourceWindow ? -1 : tab.windowId);
// Quick filters (chips next to Starred). One at a time; each shows only while some tab matches.
const FILTERS = {
  audio: { icon: 'speaker', label: 'filterAudio', test: (x) => x.audible || isMuted(x) },
  pinned: { icon: 'pin', label: 'filterPinned', test: (x) => x.pinned },
  asleep: { icon: 'moon', label: 'filterAsleep', test: (x) => x.discarded || state.toSleep.has(x.id) },
  note: { icon: 'note', label: 'filterNotes', test: (x) => !!noteOf(urlOf(x)) },
  updated: { icon: 'bolt', label: 'filterUpdated', test: (x) => isUpdated(x) },
  unseen: { icon: 'unseen', label: 'filterUnseen', test: (x) => isUnseen(x) },
};
// Its title or icon changed while nobody looked at it (the background marks it; Settings -> Cards).
const isUpdated = (tab) => !!state.changed[tab.id] && preference('markUpdated') !== false;
// Opened in the background and not looked at since (the background marks it; Settings -> Cards). One back from snooze says
// that instead.
const isUnseen = (tab) => !!state.unseen[tab.id] && !state.woken[tab.id] && preference('markUnseen') !== false;
// The Sort dropdown. 'recent' needs no sorter: state.tabs is already most recently used first.
const SORTERS = {
  order: (firstEntry, secondEntry) => windowRank(firstEntry.tab) - windowRank(secondEntry.tab) || firstEntry.tab.index - secondEntry.tab.index, // the tab strip's order (this window first)
  name: byTitle,
};

// The sections the open tabs are shown in. Each has a stable `key` (what collapsing remembers).
function sectionsFor(open) {
  const sections = new Map();
  const add = (key, information, entry) => {
    if (!sections.has(key)) sections.set(key, { key, ...information, entries: [] });
    entry.section = key;
    sections.get(key).entries.push(entry);
  };
  if (state.duplicatesView) { // one section per page that is open more than once, the copy that stays first
    const close = duplicateIds();
    for (const entry of open) add('d:' + normalizeUrl(urlOf(entry.tab)), { title: tabTitle(entry.tab) || siteOf(urlOf(entry.tab)), site: urlOf(entry.tab) }, entry);
    const out = [...sections.values()];
    out.forEach((x) => x.entries.sort((firstEntry, secondEntry) => close.has(firstEntry.tab.id) - close.has(secondEntry.tab.id)));
    return out;
  }
  if (state.sort === 'site') { // By site: one section per site or project (utils/sites.js), most recently used first; the
    // sites of a single tab together at the end, under "Other sites"
    const scopes = open.map((entry) => siteScope(urlOf(entry.tab)));
    const counts = new Map();
    for (const scope of scopes) counts.set(scope.key, (counts.get(scope.key) || 0) + 1);
    open.forEach((entry, i) => {
      const scope = scopes[i];
      if (counts.get(scope.key) > 1) add('s:' + scope.key, { title: scope.name, site: urlOf(entry.tab) }, entry);
    });
    open.forEach((entry, i) => { if (counts.get(scopes[i].key) === 1) add('s:', { title: translate('sortOtherSites') }, entry); });
    return [...sections.values()];
  }
  for (const entry of open) add('u', { title: translate('openTabs') }, entry); // one plain list, in the chosen sort
  return [...sections.values()];
}

// A tab's entry, the same object from one derive() to the next while its tab is (load() reads new ones): a full draw
// keeps the card of an entry it has drawn before when it shows the same (cardFor).
const tabEntries = new WeakMap();
function entryOf(tab) {
  let entry = tabEntries.get(tab);
  if (!entry) { entry = { kind: 'tab', key: 't' + tab.id, tab, preview: null }; tabEntries.set(tab, entry); }
  entry.preview = state.previews[tab.id] || null;
  return entry;
}
// The search's results, for the dropdown: open tabs that match (where they matched first: note, title,
// address; then how well; then recent use), and recently closed ones (the last 7 days). `q`: trimmed, lower case.
// `site`: only the tabs on it (a search's "site:"); with no words, every one of them.
function searchFor(query, site = '') {
  if (!query && !site) return { found: [], foundClosed: [] };
  const score = new Map(), tier = new Map();
  const found = state.tabs
    .filter((x) => {
      if (!onSite(urlOf(x), site)) return false;
      const points = query ? tabScore(query, x) : 1;
      if (points > 0) { score.set(x.id, points); tier.set(x.id, query ? matchTier(query, x) : 1); }
      return points > 0;
    })
    .sort((firstTab, secondTab) => tier.get(secondTab.id) - tier.get(firstTab.id) || score.get(secondTab.id) - score.get(firstTab.id)) // stable: recent use within
    .map(entryOf);
  return { found, foundClosed: closedFor(query, site) };
}
// How well an open tab matches: its title, address, note, what it is on its site, and its state ("pinned"...).
const tabScore = (query, tab) => searchScore(query, customTitle(urlOf(tab)), tab.title, urlOf(tab), noteOf(urlOf(tab)), siteField(urlOf(tab)), tabStatus(tab));
// Does a page that isn't an open tab match (`where`: 'closed', 'snoozed', 'archived'... for its state words)?
const pageMatches = (query, site, title, url, where = null) => onSite(url, site) && (!query || matches(query, customTitle(url), title, url, noteOf(url), siteField(url), pageStatus(url, where)));
// The search box's text as searched for: its words (lower case), and its "site:" (utils/query.js).
const searchWords = (text = state.query) => { const parsed = parseQuery(text); return { ...parsed, query: parsed.text.toLowerCase() }; };
function deriveSearch() {
  const { query, site } = searchWords();
  const searchResult = searchFor(query, site);
  state.found = searchResult.found;
  state.foundClosed = searchResult.foundClosed;
  state.foundQuery = state.query.trim().toLowerCase();
}
// The same for any text (the command palette's): the search box's own when it is that text, else worked out
// once per text and list of tabs.
let foundMemo = { query: null, tabs: null, closed: null, result: null };
function foundFor(text) {
  if (text === state.foundQuery) return { found: state.found, foundClosed: state.foundClosed };
  if (foundMemo.query !== text || foundMemo.tabs !== state.tabs || foundMemo.closed !== state.closed) {
    const { query, site } = searchWords(text);
    foundMemo = { query: text, tabs: state.tabs, closed: state.closed, result: searchFor(query, site) };
  }
  return foundMemo.result;
}
// While searching, the cards that don't match are dimmed (they keep their places): which ones do.
function deriveHits() {
  const { query, site } = searchWords();
  if (!query && !site) { state.hits = null; return; }
  const found = new Set(state.found.map((entry) => entry.key));
  state.hits = new Set(state.entries.filter((entry) => (entry.kind === 'tab' ? found.has(entry.key)
    : entry.kind === 'group' ? entry.tabs.some((x) => found.has('t' + x.id)) || (!!query && !site && matches(query, groupName(entry.group)))
    : entry.kind === 'closed' ? entry.item.fields.some(([title, url]) => pageMatches(query, site, title, url, 'closed'))
    : pageMatches(query, site, entry.item.title, entry.item.url, entry.kind === 'snoozed' ? 'snoozed' : null))).map((entry) => entry.key));
}
// Mark the cards on screen as matching or not (a keystroke doesn't build them again).
function markHits() {
  for (const card of document.querySelectorAll('#scroller .card')) {
    const entry = state.entries[card._i];
    card.classList.toggle('no-match', !!state.hits && !!entry && !state.hits.has(entry.key));
  }
}
const preference = (key) => (state.preferences || PREFERENCES_FALLBACK)[key];

function derive() {
  duplicateMemo = null;
  endClosedLook();
  deriveSearch();
  const query = ''; // the cards, "Snoozed" and "Recently closed" don't follow the search: its results are in the dropdown
  if (state.scope !== 'all' && !state.windows.some((windowEntry) => windowEntry.id === state.scope)) state.scope = 'all';

  const duplicateKeys = state.duplicatesView ? duplicateUrls() : null;
  // Inside a tab group (its tile was opened): only its tabs, whatever window it is in. Settings -> Show tab groups
  // as tiles off: no tiles and no group view, every tab its own card (tagged with its group).
  const groups = preference('showGroups');
  const inGroup = groups && state.group !== null && state.tabs.some((x) => x.groupId === state.group) ? state.group : null;
  state.inGroup = inGroup;
  const workspace = !duplicateKeys && !state.related && inGroup === null ? currentWorkspace() : null;
  const membership = workspace ? workspaceMembership() : null;
  state.inWorkspace = workspace ? workspace.id : null;
  const open = state.tabs
    .filter((x) => !duplicateKeys || duplicateKeys.has(normalizeUrl(urlOf(x))))
    .filter((x) => !state.related || x.id === state.related.tabId || state.related.why.has(x.id))
    // (The duplicates view shows every copy its button closes, whatever the window chosen.)
    .filter((tab) => duplicateKeys || (inGroup !== null ? tab.groupId === inGroup : state.scope === 'all' || tab.windowId === state.scope))
    .filter((tab) => !workspace || membership.has(tab, workspace.id))
    .concat(workspace ? elsewhereTabs() : NONE) // (a workspace's view: its tabs in the other windows too, with their window's tag)
    .filter((tab) => !state.starOnly || isStarred(urlOf(tab)))
    .filter((tab) => !state.filter || FILTERS[state.filter].test(tab))
    .map(entryOf);
  state.mruOrder = open.slice(); // what Alt+Q cycles through: always recent use
  if (SORTERS[state.sort]) open.sort(SORTERS[state.sort]);
  // Pinned tabs first (Settings), then the rest, each in the chosen sort ([pinned, pinned, current, ...] by recent use).
  const pinnedFirst = (firstEntry, secondEntry) => (secondEntry.tab && secondEntry.tab.pinned ? 1 : 0) - (firstEntry.tab && firstEntry.tab.pinned ? 1 : 0);
  if (preference('pinnedFirst')) open.sort(pinnedFirst);
  // A tab group's tabs show as one tile, where its first tab would be (by name: where its name goes); filters and the
  // Starred filter narrow a tile to the tabs they let through. Not inside a group, nor in the duplicates view, nor by site
  // (where each tab is with its site's, tagged with its group).
  const tile = (list) => {
    const out = groups && inGroup === null && !state.duplicatesView && !state.related && state.sort !== 'site' ? groupTiles(list) : null;
    if (out && state.sort === 'name') out.sort((firstEntry, secondEntry) => (preference('pinnedFirst') ? pinnedFirst(firstEntry, secondEntry) : 0) || cardName(firstEntry).localeCompare(cardName(secondEntry), undefined, { sensitivity: 'base', numeric: true }));
    return out;
  };
  const tiled = tile(open);
  const cards = tiled || open;
  state.tileOf = new Map();
  if (tiled) for (const entry of tiled) if (entry.kind === 'group') for (const x of entry.tabs) state.tileOf.set('t' + x.id, entry.key);
  // What Alt+Q / Alt+W step through: the cards in the order they are shown (pinned tabs first), so none is left for
  // the far end of the list. (The first Alt+W by recent use goes to the tab used just before, wherever it is: boot.)
  state.steps = cards;
  state.cardCount = cards.length;

  const all = sectionsFor(cards);
  // In a workspace's view its closed tabs follow its open ones, as cards that say so (not while a filter or the Starred
  // filter keeps only open tabs): in the same list, or, by site, in a section of their own at the end.
  const members = workspace && !state.starOnly && !state.filter ? membership.closedMembers(workspace.id).map((member) => memberEntry(workspace, member)) : NONE;
  if (members.length) {
    if (!all.length) all.push({ key: 'u', title: translate('openTabs'), entries: [] });
    if (all.length > 1) all.push({ key: 'm:', title: translate('workspaceClosedTabs', { name: workspaceLabel(workspace) }), entries: [] });
    const into = all[all.length - 1];
    for (const entry of members) { entry.section = into.key; into.entries.push(entry); }
  }
  state.memberCount = members.length;
  // A collapsed section keeps its header and hides its cards, except while searching.
  for (const section of all) section.collapsed = !query && state.collapsed.has(section.key) && !state.peek.has(section.key);
  // One plain list (no headers) when there's nothing to group by.
  state.sections = all.length === 1 && !state.duplicatesView ? [{ ...all[0], plain: true, collapsed: false }] : all;
  if (state.sort === 'site') state.steps = all.flatMap((section) => section.entries).filter((entry) => entry.kind !== 'member'); // (the cards as shown: site by site; open ones only)
  const shown = state.sections.flatMap((x) => (x.collapsed ? [] : x.entries));

  let closed = [];
  if (inGroup !== null || state.related) { /* the group view is the group's tabs only, the related view the related ones */ }
  else if (state.starOnly) {
    // Starred pages no tab has open right now: reopen them from here.
    const openUrls = new Set(state.tabs.map((tab) => normalizeUrl(urlOf(tab))));
    closed = Object.entries(state.stars)
      .filter(([key, starEntry]) => !openUrls.has(key) && (!query || matches(query, starEntry.ti, starEntry.u, noteOf(starEntry.u), pageStatus(starEntry.u))))
      .sort((firstStarEntry, secondStarEntry) => secondStarEntry[1].t - firstStarEntry[1].t)
      .map(([key, starEntry]) => ({ kind: 'star', key: 'st' + key, item: { id: key, url: starEntry.u, title: starEntry.ti, timestamp: starEntry.t }, preview: state.starPreviews[key] || null }));
  } else if (preference('showClosed')) {
    closed = closedFor(query).filter((item) => !workspace || closedInWorkspace(workspace, item)).map((item) => ({ kind: 'closed', key: 'c' + item.id, item, preview: item.preview }));
  }

  // Snoozed tabs (soonest first) get their own section; not while a filter narrows things to open tabs.
  const snoozed = state.starOnly || state.filter || state.duplicatesView || state.related || inGroup !== null || !preference('showSnoozed') ? [] : state.snoozed
    .filter((x) => !query || matches(query, x.title, x.url, noteOf(x.url), pageStatus(x.url, 'snoozed')))
    .filter((x) => !workspace || pageInWorkspace(workspace, x.url))
    .sort((firstSnoozed, secondSnoozed) => firstSnoozed.at - secondSnoozed.at)
    .map((x) => ({ kind: 'snoozed', key: 'z' + x.id, item: { id: x.id, url: x.url, title: x.title, timestamp: x.at, snooze: x }, preview: state.snoozePreviews[normalizeUrl(x.url)] || null }));

  state.entries = [...shown, ...snoozed, ...closed];
  state.snoozeCount = snoozed.length;
  state.openCount = shown.length;
  state.matchCount = open.length;
  state.matches = open; // every open tab the filters let through (collapsed sections too): "Select all" takes these
  // Ticked tabs that closed, or that the filters now hide, stay ticked only if they still exist (another window's, only while
  // a workspace's view shows it).
  const tabIds = new Set(state.tabs.map((x) => x.id));
  if (workspace) for (const x of elsewhereTabs()) tabIds.add(x.id);
  for (const id of state.picked) if (!tabIds.has(id)) state.picked.delete(id);
  deriveHits();
}

// The open tabs (sorted) with each tab group's tabs replaced by one tile, at the place of its first tab there;
// null when no tab is in a group. A tile's tabs are in tab-strip order (its picture shows the first four), and
// `recent` has them most recently used first.
function groupTiles(open) {
  const out = [], tiles = new Map();
  for (const entry of open) {
    const groupId = entry.tab.groupId;
    if (!(groupId >= 0) || !state.groups.has(groupId)) { out.push(entry); continue; }
    let tile = tiles.get(groupId);
    if (!tile) { tile = { kind: 'group', key: 'g' + groupId, group: state.groups.get(groupId), tabs: [], recent: [], url: '' }; tiles.set(groupId, tile); out.push(tile); }
    tile.tabs.push(entry.tab);
  }
  if (!tiles.size) return null;
  const rank = new Map(state.tabs.concat(state.workspaceOthers).map((x, i) => [x.id, i])); // most recently used first (this window's before the others')
  for (const tile of tiles.values()) {
    tile.recent = tile.tabs.slice().sort((firstTab, secondTab) => rank.get(firstTab.id) - rank.get(secondTab.id));
    tile.tabs.sort((firstTab, secondTab) => firstTab.windowId - secondTab.windowId || firstTab.index - secondTab.index);
  }
  return out;
}
// Where a tab is on screen: its own card, or the tile of its group.
const cardKey = (key) => state.tileOf.get(key) || key;
// What a card is sorted by under "By name": a tab's title (or site), a group's name.
const cardName = (entry) => (entry.kind === 'group' ? groupName(entry.group) : tabTitle(entry.tab) || siteOf(urlOf(entry.tab)));
// The tabs a card stands for: its own, or its group's.
const cardTabs = (entry) => (entry.kind === 'tab' ? [entry.tab] : entry.kind === 'group' ? entry.tabs : NONE);
// Did a change of ticks (`before`, then state.picked) touch this card?
const tickChanged = (before) => (entry) => cardTabs(entry).some((x) => before.has(x.id) !== state.picked.has(x.id));

// ------------------------------------------------------------------ render
// Cards fill the whole width of the card area: as many per row as fit near the preferred size
// (Settings -> Card size), then stretched so each full row reaches the right edge. A few tabs that
// can't fill one row keep a sensible size instead of stretching across the screen.
const GRID_GAP = 18;  // .grid column gap in switcher.css
const COMPACT_GRID_GAP = 10; // ...with Settings -> Cards -> Spacing: compact (html.spacing-compact)
const gridGap = () => (preference('cardSpacing') === 'compact' ? COMPACT_GRID_GAP : GRID_GAP);
const CARD_SIZES = { default: [320, 240, 420], small: [210, 160, 240], large: [420, 320, 560], list: [300, 220, 360] }; // [preferred, smallest, few tabs]
// Past this many cards the default size prefers narrower cards (MANY_CARDS_WIDTH): more fit on the screen, and each
// picture costs less to draw.
const MANY_CARDS = 48, MANY_CARDS_WIDTH = 260;
function cardWidth(cardCount) {
  // The layout width, fractional and rounded down: clientWidth rounds (half a pixel too many wraps the last
  // card), and getBoundingClientRect() is the on-screen size, which the opening pop-in scales to 96%.
  const availableWidth = Math.max(0, Math.floor(parseFloat(getComputedStyle(elements.openGrid).width) || 0));
  const { columns, width: columnWidth } = gridColumns(availableWidth);
  return cardCount < columns ? Math.min(columnWidth, (CARD_SIZES[state.cardSize] || CARD_SIZES.default)[2]) : columnWidth;
}
// How many cards fit across `avail` px near the preferred size, and how wide each then is.
function gridColumns(availableWidth) {
  const [preferred, minimumWidth] = CARD_SIZES[state.cardSize] || CARD_SIZES.default;
  const want = state.cardSize === 'default' && state.cardCount > MANY_CARDS ? MANY_CARDS_WIDTH : preferred;
  const gap = gridGap();
  let columns = Math.max(1, Math.round((availableWidth + gap) / (want + gap)));
  while (columns > 1 && (availableWidth - gap * (columns - 1)) / columns < minimumWidth) columns--;
  return { columns, width: (availableWidth - gap * (columns - 1)) / columns };
}

// What a window is called: the name it was given (Rename window…), else "This window" (the one Windowful tabs was opened
// from) or "Window 2", "Window 3"… numbered in the order the windows were opened in, so a number stays however you move
// between them.
const windowNumber = (windowId) => [...new Set([...state.otherWindows, windowId])].sort((firstWindowId, secondWindowId) => firstWindowId - secondWindowId).indexOf(windowId) + 2;
const defaultWindowLabel = (windowId) => (windowId === CONTEXT.sourceWindow ? translate('thisWindow') : translate('windowCount', { number: windowNumber(windowId) }));
const windowLabel = (windowId) => state.windowNames[windowId] || defaultWindowLabel(windowId);

// The window list on the left: "Merge all into this window", "All windows", then each window with a small
// picture of the tab it shows. Each window's ⋯ (or a right-click on it) has what can be done to it: go there, rename
// it (a double-click too), merge it, copy its links, sort its tabs, close it.
function renderWindows() {
  if (preference('showWindowList') === false) { elements.windows.hidden = true; return; }
  const hasMultipleWindows = state.windows.length > 1 && state.inGroup === null; // (a group is in one window)
  elements.windows.hidden = !hasMultipleWindows;
  elements.body.classList.toggle('with-windows', hasMultipleWindows);
  if (!hasMultipleWindows) return elements.windows.replaceChildren();
  const rows = [{ id: 'all', label: translate('allWindows'), count: state.tabs.length, activeTitle: '' }, ...state.windows];
  const top = [];
  if (state.otherWindows.length) { // every other window's tabs into this one (Undo puts them back)
    const all = makeElement('button', 'window-merge-all', null, 'windows-merge-all');
    all.type = 'button';
    all.title = translate('mergeCount', { count: state.otherWindows.length });
    all.setAttribute('aria-label', translate('mergeAll'));
    all.append(svgOf(ICON.merge), makeElement('span', 'window-label', translate('mergeAll'), 'windows-merge-all-label'));
    all.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) mergeWindows(state.otherWindows); });
    top.push(all);
  }
  elements.windows.replaceChildren(...top, ...rows.map((windowEntry) => {
    const row = makeElement('div', 'window-row', null, 'window-row'); // the window's button, and its merge button beside it (not inside: a button in a button is unreachable)
    const button = makeElement('button', 'window-button', null, windowEntry.id === 'all' ? 'window-all' : 'window-item');
    button.type = 'button';
    button.setAttribute('aria-pressed', String(state.scope === windowEntry.id));
    if (windowEntry.activeTitle) button.title = translate('activeTab', { title: windowEntry.activeTitle });
    const picture = makeElement('span', 'window-picture', null, 'window-picture');
    if (windowEntry.id === 'all') picture.append(svgOf(ICON.windows));
    else {
      const preview = windowEntry.activeId && state.previews[windowEntry.activeId];
      if (preview && preview.img) { const image = makeElement('img', '', null, 'window-preview'); image.src = preview.img; image.alt = ''; picture.append(image); }
      else { const image = makeElement('img', 'window-favicon', null, 'window-favicon'); image.src = favicon(windowEntry.activeUrl || ''); image.alt = ''; picture.append(image); }
    }
    const text = makeElement('span', 'window-text', null, 'window-text');
    // (This window, once named, says so beside its count.)
    const named = windowEntry.id === CONTEXT.sourceWindow && !!state.windowNames[windowEntry.id];
    text.append(makeElement('span', 'window-label', windowEntry.label, 'window-label'), makeElement('span', 'window-subtitle', named ? translate('windowThisCount', { count: windowEntry.count }) : translate('tabs', { count: windowEntry.count }), 'window-count'));
    button.append(picture, text);
    row.append(button);
    if (windowEntry.id !== 'all' && windowEntry.id !== CONTEXT.sourceWindow) { // pull this window's tabs into the current one (Undo puts them back)
      const mergeButton = makeElement('button', 'window-merge', null, 'window-merge');
      mergeButton.type = 'button';
      mergeButton.title = translate('mergeWindowInto', { window: windowEntry.label });
      mergeButton.setAttribute('aria-label', translate('mergeWindowInto', { window: windowEntry.label }));
      mergeButton.append(svgOf(ICON.merge));
      mergeButton.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) mergeWindows([windowEntry.id]); });
      row.append(mergeButton);
    }
    if (windowEntry.id !== 'all') { // its menu: the ⋯ beside it, a right-click on it (Shift+F10 or the menu key: onKeyDown)
      row.dataset.windowId = String(windowEntry.id);
      const more = makeElement('button', 'window-more', null, 'window-more');
      more.type = 'button';
      more.title = translate('windowMenu', { window: windowEntry.label });
      more.setAttribute('aria-label', translate('windowMenu', { window: windowEntry.label })); // (each one names its window: a screen reader tells them apart)
      more.setAttribute('aria-haspopup', 'menu');
      more.append(svgOf(ICON.more));
      more.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) windowMenu(windowEntry.id, { anchor: more }); });
      button.addEventListener('contextmenu', (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (pointerAllowed()) windowMenu(windowEntry.id, { at: { x: event.clientX, y: event.clientY } });
      });
      row.append(more);
    }
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      if (!pointerAllowed()) return;
      setScope(windowEntry.id);
      elements.search.focus();
    });
    // Dropped on: tabs (or a group) move to this window, a page opens in it (see dragToMove).
    if (windowEntry.id !== 'all') {
      const there = (tabIds) => tabIds.every((id) => (state.tabs.find((x) => x.id === id) || {}).windowId === windowEntry.id);
      dropZone(row, (dropData) => (dropData.ids ? !there(dropData.ids) : dropData.group !== undefined ? (state.groups.get(dropData.group) || {}).windowId !== windowEntry.id : dropData.page || dropData.link),
        (dropData, event) => (dropData.ids || dropData.group !== undefined ? moveToWindow(dropData, windowEntry.id) : openDropped(dropData.page || droppedLinks(event), { windowId: windowEntry.id })), 'drop-into');
    }
    return row;
  }));
}

// The window a card names, when the cards come from several (all windows shown, or a workspace's view: its tabs in the
// windows this one doesn't list too); not this one.
function windowTagLabel(windowId) {
  if (windowId === CONTEXT.sourceWindow) return '';
  const listed = state.windows.some((x) => x.id === windowId);
  return !listed || (state.scope === 'all' && state.windows.length > 1) ? windowLabel(windowId) : '';
}
function windowTag(tab) {
  const label = windowTagLabel(tab.windowId);
  return label ? makeElement('span', 'tag', label, 'card-window-tag') : null;
}
// A tab a snooze just brought back (the background reopens them unannounced), until it has been looked at.
function wokenTag(tab) {
  return state.woken[tab.id] ? makeElement('span', 'tag woken', translate('wokenTag'), 'card-woken') : null;
}
function pinnedBadge() {
  const badge = makeElement('span', 'badge', null, 'card-pinned');
  badge.append(svgOf(ICON.pin));
  badge.title = translate('pinned');
  return badge;
}

// A card's screenshot, kept from one redraw to the next (by card and capture), so its data URL isn't read and
// decoded again each time. A full redraw keeps only the ones it used (render()), so they don't pile up.
let shots = new Map(), shotsNext = null;
function shotImage(entry) {
  const preview = entry.preview;
  const cacheKey = (entry.key || entry.kind + ':' + (entry.item ? entry.item.id : entry.url)) + '|' + (preview.t || 0) + '|' + preview.img.length;
  let image = shots.get(cacheKey);
  if (!image) {
    image = makeElement('img', 'shot', null, 'card-preview');
    image.decoding = 'async';
    image.src = preview.img;
    image.alt = '';
    image._cacheKey = cacheKey;
    if (shots.size > 1000) shots.clear();
    shots.set(cacheKey, image);
  }
  if (shotsNext) shotsNext.set(cacheKey, image);
  return image;
}
// `loading`: its preview is still being read (just after the first draw): the favicon on a plain tile, nothing
// that says "no preview" or offers to capture one. `iconOnly`: no screenshots shown (Lite mode; Settings -> Cards ->
// Picture: the site's icon): always the page's icon, big, on a plain tile, and what the card is (asleep, closed...) on it.
// `note`: the first line of the page's note (noteLine), at the foot of the picture; without a screenshot, in place of what
// the placeholder says (there is no room for both).
function thumbFor(entry, { label, subtitle, icon, action, loading = false, bare = false, iconOnly = isLite(), note = null }) {
  const thumb = makeElement('div', 'thumb', null, 'card-thumb');
  const pill = () => { const element = makeElement('span', 'pill', null, 'card-pill'); element.append(svgOf(icon), label); return element; };
  if (loading || iconOnly) {
    const box = makeElement('div', 'no-preview ' + (iconOnly ? 'icon-only' : 'loading'), null, iconOnly ? 'card-icon-only' : 'card-loading');
    const tile = makeElement('div', 'tile', null, 'card-tile');
    const image = makeElement('img', '', null, 'card-tile-favicon');
    image.src = favicon(entry.url);
    image.alt = '';
    tile.append(image);
    box.append(tile);
    thumb.append(box);
    if (iconOnly && label) thumb.append(pill());
  } else if (entry.preview && entry.preview.img) {
    thumb.append(shotImage(entry));
    if (label) thumb.append(pill());
  } else {
    const box = makeElement('div', 'no-preview', null, 'card-no-preview');
    const tile = makeElement('div', 'tile', null, 'card-tile');
    const image = makeElement('img', '', null, 'card-tile-favicon');
    image.src = favicon(entry.url);
    image.alt = '';
    if (bare) { // just the page's icon (the history: no "No preview yet", nothing can be captured there)
      tile.append(image);
      box.classList.add('bare');
      box.append(tile);
      thumb.append(box);
      return thumb;
    }
    const badge = makeElement('span', 'icon', null, 'card-tile-badge');
    badge.append(svgOf(icon));
    tile.append(image, badge);
    box.append(tile, ...(note ? [note] : [makeElement('div', 'label', label || translate('noPreview'), 'card-no-preview-label'), makeElement('div', 'subtitle', subtitle || '', 'card-no-preview-subtitle')]));
    if (action) box.append(action);
    thumb.append(box);
    return thumb;
  }
  if (note) thumb.append(note);
  return thumb;
}

// Star / unstar the page a card shows. Stars live only in Windowful tabs (not Chrome's bookmarks).
function starButton(entry) {
  const on = isStarred(entry.url);
  const button = makeElement('button', 'star' + (on ? ' on' : ''), null, 'card-star-button');
  button.type = 'button';
  button.title = translate(on ? 'unstar' : 'star') + (IS_MAC ? ' (⌥S)' : ' (Alt+S)');
  button.setAttribute('aria-label', translate(on ? 'unstarAria' : 'starAria'));
  button.setAttribute('aria-pressed', String(on));
  button.append(svgOf(ICON.star));
  button.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) star(entry); });
  return button;
}

// "Capture preview" on a card that has none: shows that tab for a moment, then comes back. (Not while the cards show no
// screenshots: Lite mode, Settings -> Cards -> Picture.)
const canCapture = (tab) => showsShots() && !tab.discarded && isCapturableUrl(urlOf(tab)) && !state.noCapture.has(normalizeUrl(urlOf(tab))) && state.hostAllowed;
function captureButton(entry) {
  const busy = state.capturing === entry.tab.id;
  const button = makeElement('button', 'snap', translate(busy ? 'capturing' : 'capturePreview'), 'card-capture');
  button.type = 'button';
  button.disabled = busy;
  button.title = translate('captureTitle') + (IS_MAC ? ' (⌥P)' : ' (Alt+P)');
  button.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) captureOne(entry); });
  return button;
}

// How long ago a tab was last viewed, once that is a whole day or more ("3 days ago"). Chrome keeps
// that time itself (tab.lastAccessed, Chrome 121 and later); without it nothing is shown.
const DAY_MILLISECONDS = 24 * 60 * 60 * 1000;
function tabAge(tab) {
  if (!preference('showAge') || preference('showUsedTime')) return null; // Settings: Show "days ago" tags (when each tab was last used says more)
  const days = tab.lastAccessed > 0 ? Math.floor((Date.now() - tab.lastAccessed) / DAY_MILLISECONDS) : 0;
  return days >= 1 ? makeElement('span', 'tag age', translate('ageDays', { count: days }), 'card-age') : null;
}

// ---- Settings -> Cards: what each card shows, and how (the choices: utils/store.js; what is only a look: applyCardLook)
// Without its picture (Picture: none, or the List size) a card is its header row alone: its tags, its note and its quick
// buttons sit in that row (switcher.css .grid.list).
const rowCards = () => state.cardSize === 'list' || preference('cardPicture') === 'none';
// Its buttons: shown on hover (or always), all of them; "Only ×" the one that closes it (or takes it off its list); "None"
// none at all, not even its tick box. Its menu has everything either way: a right-click, Shift+F10 or the menu key, a long
// touch (holdForMenu).
const allButtonsShown = () => preference('cardButtons') === 'hover' || preference('cardButtons') === 'always';
const closeButtonShown = () => preference('cardButtons') !== 'none';
// Where its quick buttons go: on its picture, or, always shown, in a row of their own under it (clear of what is on it).
const quickPlace = (card, thumb) => (preference('cardButtons') === 'always' ? card : thumb);
// When each tab was last used, on every card ("5m ago", "2h ago"; instead of "days ago"). Chrome 121 and later and Firefox
// keep that time (tab.lastAccessed); without it, nothing.
const usedTime = (tab) => (preference('showUsedTime') === true && tab.lastAccessed > 0 ? agoShort(tab.lastAccessed) : '');
function usedTag(tab) {
  const text = usedTime(tab);
  return text ? makeElement('span', 'tag age', text, 'card-used') : null;
}
// The first line of a page's note: at the foot of its card's picture, or after the title in a row.
const noteFirstLine = (text) => text.split('\n').map((line) => line.trim()).find(Boolean) || '';
function noteLine(url) {
  const first = preference('showNotePreview') === false ? '' : noteFirstLine(noteOf(url));
  if (!first) return null;
  const line = makeElement('span', 'note-line', null, 'card-note');
  line.append(svgOf(ICON.note), makeElement('span', 'note-line-text', first, 'card-note-text'));
  return line;
}
// How many highlights the page has (utils/highlights.js), and their mark after a tab's title: a click opens the Highlights
// dialog on that page.
const highlightCountOf = (url) => (url && state.highlightCounts[urlKey(url)]) || 0;
function highlightMark(url) {
  const count = highlightCountOf(url);
  if (!count) return null;
  const mark = makeElement('button', 'highlight-mark', null, 'card-highlights');
  mark.type = 'button';
  mark.tabIndex = -1; // (the keyboard has the dialog: the menu, the palette)
  mark.append(svgOf(ICON.highlight), makeElement('span', '', String(count), 'card-highlights-count'));
  mark.title = translate('cardHighlights', { count });
  mark.setAttribute('aria-label', mark.title);
  mark.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) openHighlights({ page: urlKey(url) }).catch((error) => toast(translate('actionFailed'), error)); });
  return mark;
}
// The colour a grouped tab's card is edged in, outside its group's own view ('': none).
const groupEdge = (tab) => (preference('showGroupEdge') !== false && tab.groupId >= 0 && tab.groupId !== state.inGroup && state.groups.has(tab.groupId) ? groupColor(state.groups.get(tab.groupId)) : '');
// A sleeping tab's moon in its row, when sleeping tabs aren't dimmed (on a picture its "Asleep" says it).
function asleepBadge() {
  const badge = makeElement('span', 'badge', null, 'card-asleep');
  badge.append(svgOf(ICON.moon));
  badge.title = translate('sleeping');
  return badge;
}

// Everything a tab's card shows, as text: a full draw keeps a card whose tab and text are the same as when it was
// built (cardFor), instead of building it again. Anything new a card shows must be in here.
function cardSignature(entry, index) {
  const tab = entry.tab, url = urlOf(tab), group = tab.groupId >= 0 ? state.groups.get(tab.groupId) : null;
  return [index < 9 ? index : -1, tab.title, url, favicon(url), tab.pinned, tab.discarded, state.slept.has(tab.id), tab.audible, isMuted(tab),
    tab.groupId, group ? group.title + '|' + group.color : '', state.inGroup, tab.lastAccessed > 0 ? Math.floor((Date.now() - tab.lastAccessed) / DAY_MILLISECONDS) : 0, windowTagLabel(tab.windowId),
    state.woken[tab.id] || 0, state.picked.has(tab.id), state.toSleep.has(tab.id), !!state.hits && !state.hits.has(entry.key),
    entry.preview ? (entry.preview.t || 0) + ':' + (entry.preview.img || '').length : 0, state.previewPending.has(tab.id), isStarred(url), noteOf(url),
    state.cardWidth >= 300, state.cardSize, state.duplicatesView, state.duplicatesView && duplicateIds().has(tab.id), canCapture(tab), state.capturing === tab.id,
    getLocale(), isLite(), isUpdated(tab), state.related ? state.related.why.get(tab.id) || '' : '',
    isUnseen(tab), customTitle(url), workspaceTagSignature(tab),
    preference('cardButtons'), preference('cardPicture'), preference('showHost'), preference('showFavicons'), preference('showTags'), preference('showNotePreview'), usedTime(tab), groupEdge(tab), preference('dimAsleep'),
    highlightCountOf(url)].join('\u0001');
}
// The same for a workspace's closed tab's card.
function memberSignature(entry) {
  const url = entry.url, workspace = workspaceById(entry.workspaceId);
  return [entry.member.title, url, favicon(url), customTitle(url), workspace ? workspaceLabel(workspace) : '', entry.preview ? (entry.preview.t || 0) + ':' + (entry.preview.img || '').length : 0,
    isStarred(url), noteOf(url), !!state.hits && !state.hits.has(entry.key), state.cardSize, getLocale(), isLite(),
    preference('cardButtons'), preference('cardPicture'), preference('showFavicons'), preference('showNotePreview')].join('\u0001');
}
// The cards a full draw keeps while they show the same: open tabs', and a workspace's closed tabs'.
const signatureOf = (entry, index) => (entry.kind === 'tab' ? cardSignature(entry, index) : entry.kind === 'member' ? memberSignature(entry) : null);
// A card for `entry` at `index`: the one on screen when nothing it shows has changed (`reusable`: entry -> its card,
// render()), else a new one.
function cardFor(entry, index, reusable) {
  const old = reusable && (entry.kind === 'tab' || entry.kind === 'member') ? reusable.get(entry) : null;
  if (!old || old._preferences !== state.preferences || old._signature !== signatureOf(entry, index)) return renderCard(entry, index);
  old._i = index;
  old.setAttribute('aria-selected', String(index === state.selected));
  if (index === state.selected) selectedCard = old;
  const shot = old.querySelector('img.shot');
  if (shot && shot._cacheKey && shotsNext) shotsNext.set(shot._cacheKey, shot); // (its picture stays cached)
  return old;
}
function renderCard(entry, index) {
  const card = buildCard(entry, index);
  if (entry.kind === 'tab' || entry.kind === 'member') { card._entry = entry; card._preferences = state.preferences; card._signature = signatureOf(entry, index); }
  return card;
}
function buildCard(entry, index) {
  if (entry.kind === 'group') return renderGroupCard(entry, index);
  // "Sleeping" is only for tabs Chrome unloaded while we were watching (Memory Saver
  // etc.): discarded now AND seen being discarded in this browser session. A tab that
  // is merely discarded because Chrome restored it lazily after a restart is not
  // sleeping: it shows its stored preview normally. Neither is a tab with no preview.
  const asleep = entry.kind === 'tab' && !!entry.tab.discarded && state.slept.has(entry.tab.id);
  const picked = entry.kind === 'tab' && state.picked.has(entry.tab.id);
  const willSleep = entry.kind === 'tab' && state.toSleep.has(entry.tab.id);
  const dim = !!state.hits && !state.hits.has(entry.key); // searching, and this card doesn't match
  const card = makeElement('div', 'card' + (entry.kind === 'closed' || entry.kind === 'star' ? ' closed' : entry.kind === 'member' ? ' closed member' : '') + (asleep || willSleep ? ' asleep' : '') + (picked ? ' picked' : '') + (dim ? ' no-match' : ''), null, 'card-' + entry.kind);
  card.id = 'opt-' + entry.key;
  card.setAttribute('role', 'option');
  card.setAttribute('aria-selected', String(index === state.selected)); // the cursor (one card)
  card._i = index; // its place in state.entries (select() and the mouse find cards by it)
  if (index === state.selected) selectedCard = card;
  if (entry.kind === 'tab') card.setAttribute('aria-checked', String(picked)); // ticked for a quick action (any number)

  const head = makeElement('div', 'head', null, 'card-head');
  const faviconImage = makeElement('img', 'favicon', null, 'card-favicon');
  faviconImage.alt = '';

  if (entry.kind === 'tab') {
    const tab = entry.tab;
    entry.url = urlOf(tab);
    faviconImage.src = favicon(entry.url);
    const host = hostOf(entry.url);
    if (index < 9) head.append(makeElement('span', 'key-number', String(index + 1), 'card-number')); // the first nine are numbered: press 1-9 to switch to them
    const title = tabTitle(tab); // (its own name, when it was given one: the tooltip keeps the page's title)
    if (closeButtonShown()) head.append(pickBox(entry, picked)); // (without any buttons: Ctrl+click, Ctrl+Space or its menu tick it)
    if (preference('showFavicons') !== false) head.append(faviconImage);
    head.append(makeElement('span', 'title', title || host || translate('untitled'), 'card-title'));
    const highlights = highlightMark(entry.url);
    if (highlights) head.append(highlights);
    // Its tags (days since it was used, its window, pinned, back from snooze) sit on the picture, top left, as
    // small pills; in a list, compact in the row. The header keeps its room for the title. (Settings -> Cards: none at all.)
    const flags = makeElement('span', 'flags', null, 'card-flags');
    if (preference('showTags') !== false) {
      flags.append(...[relatedTag(tab), isUpdated(tab) && makeElement('span', 'tag updated', translate('updatedTag'), 'card-updated'), isUnseen(tab) && makeElement('span', 'tag unseen', translate('unseenTag'), 'card-unseen'),
        joinedTag(tab), groupTag(tab, 'tag', 'card-group-tag'), workspaceTag(tab), siteTag(entry.url, 'tag', 'card-site-tag'), tabAge(tab) || usedTag(tab), windowTag(tab), wokenTag(tab), tab.pinned && pinnedBadge()].filter(Boolean));
    }
    // The site name only fits next to the title on wider cards, and only when no tags compete with it; narrow
    // ones keep the title readable (the full URL is in the tooltip). Settings -> Cards: always, or never.
    const showHost = preference('showHost');
    if (title && host && (showHost === 'always' || (showHost === 'auto' && !flags.firstChild && state.cardWidth >= 300 && !rowCards()))) head.append(makeElement('span', 'host', host.replace(/^www\./, ''), 'card-host'));
    if (state.duplicatesView) { const goes = duplicateIds().has(tab.id); head.append(makeElement('span', 'tag ' + (goes ? 'goes' : 'stays'), translate(goes ? 'duplicateCloses' : 'duplicateStays'), goes ? 'card-duplicate-closes' : 'card-duplicate-stays')); }
    if (tab.audible || isMuted(tab)) head.append(audioBadge(tab)); // playing sound (or muted): click to mute / unmute
    const buttons = allButtonsShown() ? [starButton(entry)] : [];
    if (closeButtonShown()) {
      const x = makeElement('button', 'close-button', null, 'card-close');
      x.type = 'button';
      x.title = translate('closeTabTitle');
      x.setAttribute('aria-label', translate('closeTab'));
      x.append(svgOf(ICON.close));
      x.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) closeTab(entry); });
      buttons.push(x);
    }
    if (buttons.length) head.append(headButtons(...buttons));
    card.title = (tab.title || '') + '\n' + entry.url + (asleep ? '\n' + translate('sleepingTip') : '');
    const edge = groupEdge(tab); // (Settings -> Cards: a grouped tab's card edged in its group's colour)
    if (edge) { card.classList.add('group-edge'); card.dataset.groupColor = edge; }
    const note = noteLine(entry.url);
    if (rowCards()) { // List, or no picture: one line; the tags, the note and the quick buttons sit in the row
      const titleElement = head.querySelector('.title');
      if (note) titleElement.after(note);
      if (flags.firstChild) titleElement.after(flags);
      if ((asleep || willSleep) && preference('dimAsleep') === false) head.insertBefore(asleepBadge(), head.querySelector('.head-buttons'));
      if (allButtonsShown()) head.insertBefore(quickActions(entry), head.querySelector('.head-buttons'));
      card.append(head);
      return finishCard(card, entry);
    }
    // No preview just means Chrome only lets us screenshot the visible tab and
    // we haven't seen this one yet; it's an awake background tab, not asleep.
    // The placeholder shows the domain, since narrow cards hide it in the header.
    const subtitle = showHost === 'never' ? '' : host;
    const iconOnly = !showsShots();
    const thumb = thumbFor(entry, asleep || willSleep
      ? { label: translate(willSleep ? 'willSleep' : 'sleeping'), subtitle, icon: ICON.moon, iconOnly, note }
      : !entry.preview && state.previewPending.has(tab.id) ? { loading: true, iconOnly, note }
      : { label: entry.preview || iconOnly ? '' : translate('noPreview'), subtitle, icon: ICON.camera, action: !entry.preview && canCapture(tab) && allButtonsShown() ? captureButton(entry) : null, iconOnly, note });
    if (flags.firstChild) thumb.append(flags);
    card.append(head, thumb);
    if (allButtonsShown()) quickPlace(card, thumb).append(quickActions(entry));
  } else {
    const item = entry.item;
    entry.url = item.url;
    faviconImage.src = favicon(entry.url);
    const title = item.title || hostOf(item.url);
    // Some entries (e.g. closed windows) come without a time: no time tag then.
    const ago = timeAgo(item.timestamp / 1000);
    if (preference('showFavicons') !== false) head.append(faviconImage);
    head.append(makeElement('span', 'title', (item.kind !== 'window' && customTitle(item.url)) || title, 'card-title'));
    if (ago && entry.kind === 'closed') head.append(makeElement('span', 'tag', ago, 'card-closed-ago'));
    if (entry.kind === 'snoozed') head.append(makeElement('span', 'tag snooze', translate('wakesAt', { time: whenLabel(item.timestamp) }), 'card-wakes'));
    if (entry.kind === 'member' && rowCards()) head.append(makeElement('span', 'tag member-closed', translate('closedLabel'), 'card-member-closed')); // (no picture to say it)
    const buttons = [];
    if (entry.kind === 'closed' && closeButtonShown()) buttons.push(deleteButton(translate('closedRemove'), 'card-closed-remove', () => forgetClosed(entry))); // (its star is in its ⋯)
    if (entry.kind !== 'closed' && item.kind !== 'window' && allButtonsShown()) buttons.push(starButton(entry));
    if (entry.kind === 'member' && closeButtonShown()) { // its bin takes it out of its workspace (Undo puts it back): not the × that closes a tab
      const workspace = workspaceById(entry.workspaceId);
      buttons.push(deleteButton(translate('memberRemove', { name: workspace ? workspaceLabel(workspace) : '' }), 'card-member-remove', () => closeTab(entry, 'click')));
    }
    if (entry.kind === 'snoozed' && closeButtonShown()) { // × cancels the snooze (the tab is not reopened)
      const x = makeElement('button', 'close-button', null, 'card-cancel-snooze');
      x.type = 'button';
      x.title = translate('cancelSnooze');
      x.setAttribute('aria-label', translate('cancelSnooze'));
      x.append(svgOf(ICON.close));
      x.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) closeTab(entry); });
      buttons.push(x);
    }
    if (buttons.length) head.append(headButtons(...buttons));
    card.title = entry.kind === 'snoozed' ? translate('snoozedTip', { title }) + '\n' + item.url : translate('reopenTip', { title }) + (item.kind !== 'window' ? '\n' + item.url : '');
    const quick = (entry.kind === 'closed' || entry.kind === 'member') && allButtonsShown() ? closedQuick(entry) : null; // its note and ⋯ (everything else it can do)
    const note = item.kind !== 'window' ? noteLine(entry.url) : null;
    if (rowCards()) {
      if (note) head.querySelector('.title').after(note);
      if (quick) head.insertBefore(quick, head.querySelector('.head-buttons'));
      card.append(head);
      return finishCard(card, entry);
    }
    const subtitle = preference('showHost') === 'never' ? '' : hostOf(entry.url);
    const [label, icon] = entry.kind === 'snoozed' ? [translate('snoozedLabel'), ICON.clock] : entry.kind === 'star' ? [translate('starred'), ICON.star]
      : [translate('closedLabel'), ICON.history]; // (a workspace's closed tab too: its picture greyed, "Closed")
    const thumb = thumbFor(entry, { label, subtitle, icon, iconOnly: !showsShots(), note });
    card.append(head, thumb);
    if (quick) quickPlace(card, thumb).append(quick);
  }
  return finishCard(card, entry);
}

// ---- tab groups: Chrome's groups as tiles among the cards (derive: groupTiles). A tile's picture is its first
// tabs (up to four), in the group's colour; opening it (click, Enter, its number) shows only that group's tabs
// (the group view), and every open of Windowful tabs shows them until the group is left (its "All tabs" button, or
// Backspace in the empty search box).
const groupColor = (group) => (group && GROUP_COLORS.includes(group.color) ? group.color : 'grey');
// A group without a name is called by its colour ("Blue group"), as Chrome shows it: by its colour only.
const groupName = (group) => (group && group.title) || translate('groupUnnamed', { color: groupColor(group) });
function renderGroupCard(entry, index) {
  const group = entry.group, tabCount = entry.tabs.length, name = groupName(group);
  const dim = !!state.hits && !state.hits.has(entry.key);
  // Its tabs' ticks: all of them (the tile looks ticked), some (its box shows a dash), or none.
  const ticked = entry.tabs.filter((x) => state.picked.has(x.id)).length;
  const on = ticked && ticked === tabCount ? true : ticked ? 'mixed' : false;
  const card = makeElement('div', 'card group-tile' + (dim ? ' no-match' : '') + (on === true ? ' picked' : ''), null, 'card-group');
  card.id = 'opt-' + entry.key;
  card.dataset.groupColor = groupColor(group);
  card.setAttribute('role', 'option');
  card.setAttribute('aria-selected', String(index === state.selected));
  card.setAttribute('aria-checked', String(on));
  card.setAttribute('aria-label', translate('groupAria', { name, tabs: translate('tabs', { count: tabCount }) }));
  card._i = index;
  if (index === state.selected) selectedCard = card;
  const head = makeElement('div', 'head', null, 'card-head');
  if (index < 9) head.append(makeElement('span', 'key-number', String(index + 1), 'card-number'));
  if (closeButtonShown()) head.append(pickBox(entry, on));
  head.append(makeElement('span', 'group-dot', null, 'card-group-dot'), makeElement('span', 'title', name, 'card-title'), makeElement('span', 'tag group-count', translate('tabs', { count: tabCount }), 'card-group-count'));
  // × closes the group's tabs, as on a tab's card (Undo brings them back, in their group).
  if (closeButtonShown()) {
    const x = makeElement('button', 'close-button', null, 'card-close');
    x.type = 'button';
    x.title = translate('groupClose');
    x.setAttribute('aria-label', translate('groupClose'));
    x.append(svgOf(ICON.close));
    x.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) closeTab(entry); });
    head.append(headButtons(x));
  }
  card.title = [translate('groupTip', { name }), ...entry.tabs.slice(0, 12).map((x) => '· ' + (tabTitle(x) || siteOf(urlOf(x)))), ...(tabCount > 12 ? ['…'] : [])].join('\n');
  let quick = null;
  if (allButtonsShown()) {
    const more = makeElement('button', 'quick-button', null, 'quick-more');
    more.type = 'button';
    more.title = translate('cardMenu');
    more.setAttribute('aria-label', translate('cardMenu'));
    more.setAttribute('aria-haspopup', 'menu');
    more.append(svgOf(ICON.more));
    more.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) cardMenu(entry, { anchor: more }); });
    quick = makeElement('div', 'quick', null, 'card-quick-actions');
    quick.append(more);
  }
  const flags = preference('showTags') !== false ? groupFlags(entry) : null; // (Settings -> Cards: no tags at all)
  if (rowCards()) { // a row: its colour, name, count, what its tabs are doing, the first four favicons
    const peek = makeElement('span', 'peek', null, 'card-group-peek');
    for (const x of entry.tabs.slice(0, 4)) { const i = makeElement('img', '', null, 'card-group-favicon'); i.src = favicon(urlOf(x)); i.alt = ''; peek.append(i); }
    if (flags && flags.firstChild) head.querySelector('.group-count').after(flags);
    head.insertBefore(peek, head.querySelector('.head-buttons'));
    if (quick) head.insertBefore(quick, head.querySelector('.head-buttons'));
    card.append(head);
    return finishCard(card, entry);
  }
  // As many cells as it has tabs, up to four (switcher.css .group-mosaic.n1-n4): one fills the picture, two sit side by
  // side, three are one big and two small, four two by two. No empty placeholders. (No screenshots shown: their icons.)
  const shown = entry.tabs.slice(0, 4);
  const thumb = makeElement('div', 'thumb group-mosaic n' + shown.length, null, 'card-thumb');
  for (const x of shown) {
    const cell = makeElement('div', 'group-cell', null, 'card-group-cell');
    const preview = showsShots() && state.previews[x.id];
    if (preview && preview.img) cell.append(shotImage({ key: 'gt' + x.id, preview }));
    else { const image = makeElement('img', 'group-favicon', null, 'card-group-favicon'); image.src = favicon(urlOf(x)); image.alt = ''; cell.append(image); }
    thumb.append(cell);
  }
  if (tabCount > 4) thumb.append(makeElement('span', 'pill', translate('groupMoreCount', { count: tabCount - 4 }), 'card-group-more'));
  if (flags && flags.firstChild) thumb.append(flags);
  card.append(head, thumb);
  if (quick) quickPlace(card, thumb).append(quick);
  return finishCard(card, entry);
}
// What a tile says about its tabs, as small pills on its picture (in a list, in its row): the current tab is in it,
// its window (with Show all windows), collapsed in Chrome's tab strip, and how many of its tabs play sound (or are
// muted), sleep, have a note or a star.
function groupFlags(entry) {
  const box = makeElement('span', 'flags', null, 'card-flags');
  const tabs = entry.tabs;
  if (tabs.some((x) => x.id === CONTEXT.sourceTab)) box.append(makeElement('span', 'tag here', translate('groupHere'), 'card-group-here'));
  const windowTagElement = windowTag({ windowId: entry.group.windowId });
  if (windowTagElement) box.append(windowTagElement);
  if (entry.group.collapsed) box.append(makeElement('span', 'tag', translate('groupCollapsed'), 'card-group-collapsed'));
  const count = (icon, amount, label, testid) => {
    if (!amount) return;
    const badge = makeElement('span', 'badge group-flag', null, testid);
    badge.append(svgOf(ICON[icon]), makeElement('span', 'count-badge', String(amount), testid + '-count'));
    badge.title = label;
    badge.setAttribute('role', 'img');
    badge.setAttribute('aria-label', label);
    box.append(badge);
  };
  const sound = tabs.filter((x) => x.audible || isMuted(x)).length;
  const asleep = tabs.filter((x) => x.discarded || state.toSleep.has(x.id)).length;
  const notes = tabs.filter((x) => noteOf(urlOf(x))).length;
  const stars = tabs.filter((x) => isStarred(urlOf(x))).length;
  count(tabs.some((x) => x.audible && !isMuted(x)) ? 'speaker' : 'muted', sound, translate('groupFlagSound', { count: sound }), 'card-group-sound');
  count('moon', asleep, translate('groupFlagAsleep', { count: asleep }), 'card-group-asleep');
  count('note', notes, translate('groupFlagNotes', { count: notes }), 'card-group-notes');
  count('star', stars, translate('groupFlagStars', { count: stars }), 'card-group-stars');
  const unseen = tabs.filter(isUnseen).length;
  count('unseen', unseen, translate('groupFlagUnseen', { count: unseen }), 'card-group-unseen');
  return box;
}

// The group view's title row: "‹ All tabs" (with its key), the group's colour and name (the section's heading), how many tabs.
function renderGroupBar() {
  const group = state.inGroup !== null ? state.groups.get(state.inGroup) : null;
  elements.body.classList.toggle('in-group', !!group);
  elements.groupLeave.hidden = elements.groupDot.hidden = elements.groupCount.hidden = !group;
  elements.openHeading.textContent = group ? groupName(group) : translate('openTabs');
  if (!group) { delete elements.body.dataset.groupColor; return; }
  elements.body.dataset.groupColor = groupColor(group);
  elements.groupCount.textContent = translate('tabs', { count: state.matchCount });
  elements.groupLeave.title = translate('groupLeaveTitle');
}

// The star and × of a card's header: laid over the end of the title (they show on hover, on the selected card
// and with the focus), so while hidden they take none of its room.
// A card's delete button (a trash can, red on hover): a recently closed entry off the list, a page out of the history.
function deleteButton(label, testid, onDelete) {
  const button = makeElement('button', 'close-button delete', null, testid);
  button.type = 'button';
  button.title = label + (IS_MAC ? ' (⌘⌫)' : ' (Del)');
  button.setAttribute('aria-label', label);
  button.append(svgOf(ICON.trash));
  button.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) onDelete(); });
  return button;
}

// Middle-click (the mouse wheel) on `node` runs `fn`. Pressing the wheel would start Chrome's auto-scroll first,
// which swallows the click, so that is turned off on it.
function onMiddleClick(node, callback) {
  node.addEventListener('mousedown', (event) => { if (event.button === 1) event.preventDefault(); });
  node.addEventListener('auxclick', (event) => { if (event.button !== 1) return; event.preventDefault(); event.stopPropagation(); if (pointerAllowed()) callback(); });
}

function headButtons(...buttons) {
  const box = makeElement('span', 'head-buttons' + (buttons.length > 1 ? ' two' : ''), null, 'card-head-buttons');
  box.append(...buttons);
  return box;
}

// What every card does, whatever it shows: click to open, drag to move, right-click for its menu (hovering selects nothing).
function finishCard(card, entry) {
  // Its address, for screen readers (on screen it is only in the tooltip): the card's description. A workspace's closed tab
  // says it is closed there too, whatever its picture shows (none, its icon, its note in place of the words).
  const address = siteOf(entry.url) || entry.url;
  const description = makeElement('span', '', entry.kind === 'group' ? entry.tabs.map((x) => tabTitle(x) || siteOf(urlOf(x))).join(', ') : entry.kind === 'member' ? [address, translate('closedLabel')].filter(Boolean).join(' · ') : address, 'card-description');
  description.id = 'description-' + card.id;
  description.hidden = true;
  card.append(description);
  card.setAttribute('aria-describedby', description.id);
  mouseOnly(card);
  card.addEventListener('click', (event) => {
    event.stopPropagation();
    if (!pointerAllowed() || heldForMenu()) return; // (the finger lifted after a long touch opened its menu)
    // Ctrl+click (Cmd+click on a Mac) ticks a tab, Shift+click shows the preview big. A plain click always
    // switches, ticks or not (the tick box itself ticks, and Shift+click on it ticks a range).
    if ((event.ctrlKey || event.metaKey) && (entry.kind === 'tab' || entry.kind === 'group')) return pick(entry);
    if ((event.ctrlKey || event.metaKey) && entry.kind === 'member') return openMembers(entry.workspaceId, [entry.member.id], { focus: false }); // (behind, as a link would)
    if (event.shiftKey) return openBig(entry);
    choose(state.entries.indexOf(entry));
  });
  // Right-click: the card's own menu at the pointer (the same as ⋯ and Shift+F10), not Chrome's.
  card.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (!pointerAllowed() || heldForMenu()) return; // (a long touch opened it already: holdForMenu)
    select(card._i, { scroll: false });
    cardMenu(entry, { at: { x: event.clientX, y: event.clientY } });
  });
  // Drag (see dragToMove): a tab onto a group's tile, a window, Snoozed or Recently closed; By order, also before /
  // after other cards. A page that isn't open: onto the open tabs, a tile or a window, to open it there.
  if ((entry.kind === 'tab' || entry.kind === 'group') && !state.duplicatesView) dragToMove(card, entry);
  else if (entry.kind === 'closed' || entry.kind === 'snoozed' || entry.kind === 'star' || entry.kind === 'member') dragToOpen(card, entry);
  // Middle-click (the mouse wheel): what Del does - a tab (or a tile's tabs) closes, a recently closed page leaves the
  // list, a snoozed one its snooze; a starred page that isn't open, or a workspace's closed tab, opens behind Windowful
  // tabs, as a link would.
  onMiddleClick(card, () => (entry.kind === 'star' ? historyBehind(entry.item).catch((error) => toast(translate('actionFailed'), error))
    : entry.kind === 'member' ? openMembers(entry.workspaceId, [entry.member.id], { focus: false }) : closeTab(entry)));
  // Hovering doesn't select: the selection (the lifted card, what Enter opens) stays where the keyboard put it;
  // a click switches to the tab.
  return card;
}

// A section: a header you can click to collapse it (remembered between opens), then its cards.
// Buttons inside a card are for the mouse: an option can't hold buttons (screen readers drop them), and the
// keyboard reaches all of them through the card's menu (Shift+F10, cardMenu) and the keys.
// A press doesn't move the focus to one (it stays where it was, in the search box); when one is given the focus
// anyway (a note card closing gives it back to its button), it isn't hidden while it has it: Chrome refuses
// aria-hidden on the focused element.
function mouseOnly(card) {
  card.querySelectorAll('button').forEach((button) => {
    button.tabIndex = -1;
    button.setAttribute('aria-hidden', 'true');
    button.addEventListener('mousedown', (event) => { if (event.button === 0) event.preventDefault(); });
    button.addEventListener('focus', () => button.removeAttribute('aria-hidden'));
    button.addEventListener('blur', () => button.setAttribute('aria-hidden', 'true'));
  });
}

// A long touch on a card (a finger held still for half a second) opens its menu there, as a right-click does: on a touch
// screen, the way to everything a card can do, whichever buttons it shows (Settings -> Cards). The click, and the browser's
// own context menu, that lifting the finger then makes do nothing (finishCard). One set of listeners, on the card area.
const LONG_PRESS_MILLISECONDS = 500, LONG_PRESS_TOLERANCE = 10; // (px the finger may move meanwhile)
let longPressAt = -Infinity; // when a long touch last opened a card's menu
const heldForMenu = () => performance.now() - longPressAt < 1000;
function holdForMenu(area) {
  let timer = 0, start = null;
  const cancel = () => { clearTimeout(timer); timer = 0; start = null; };
  area.addEventListener('pointerdown', (event) => {
    cancel();
    const card = event.pointerType === 'touch' && event.isPrimary && event.target instanceof Element ? event.target.closest('.card') : null;
    if (!card || event.target.closest('button')) return; // (a card's own button does what it does)
    const at = { x: event.clientX, y: event.clientY };
    start = at;
    timer = setTimeout(() => {
      timer = 0;
      start = null;
      const entry = state.entries[card._i];
      if (!card.isConnected || !entry || card.id !== 'opt-' + entry.key || state.done || !pointerAllowed()) return;
      longPressAt = performance.now();
      select(card._i, { scroll: false });
      cardMenu(entry, { at });
    }, LONG_PRESS_MILLISECONDS);
  });
  area.addEventListener('pointermove', (event) => { if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > LONG_PRESS_TOLERANCE) cancel(); });
  for (const type of ['pointerup', 'pointercancel', 'dragstart', 'scroll']) area.addEventListener(type, cancel, true);
}

function renderSection(section, startIndex, reusable = null) {
  const box = makeElement('div', 'group-section' + (section.collapsed ? ' collapsed' : ''), null, 'section');
  box.setAttribute('role', 'group');
  if (!section.plain) {
    box.setAttribute('aria-label', section.title);
    const head = makeElement('button', 'group-head', null, 'section-toggle');
    head.type = 'button';
    head.setAttribute('aria-expanded', String(!section.collapsed));
    head.title = translate(section.collapsed ? 'sectionShow' : 'sectionCollapse');
    const chevron = makeElement('span', 'chevron', null, 'section-chevron');
    chevron.append(svgOf(ICON.chevron));
    head.append(chevron);
    if (section.site) {
      const faviconImage = makeElement('img', 'section-favicon', null, 'section-favicon');
      faviconImage.src = favicon(section.site);
      faviconImage.alt = '';
      head.append(faviconImage);
    }
    const name = makeElement('span', 'group-name', section.title, 'section-name');
    name.id = 'section-' + hashOf(section.key);
    head.append(name, makeElement('span', 'count-badge', String(section.entries.length), 'section-count'));
    if (section.collapsed) { // a peek at what's inside
      const peek = makeElement('span', 'peek', null, 'section-peek');
      for (const entry of section.entries.slice(0, 8)) { const i = makeElement('img', '', null, 'section-peek-favicon'); i.src = favicon(entry.kind === 'member' ? entry.url : urlOf(entry.tab || entry.tabs[0])); i.alt = ''; peek.append(i); }
      head.append(peek);
    }
    head.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) toggleSection(section.key); });
    const headerRow = makeElement('div', 'header-row', null, 'section-header');
    headerRow.append(head);
    box.append(headerRow);
  }
  if (!section.collapsed) {
    // (cards without their pictures are rows, as a list's, at their size's width: Settings -> Cards)
    const grid = makeElement('div', 'grid' + (state.cardSize === 'default' ? '' : ' ' + state.cardSize) + (rowCards() && state.cardSize !== 'list' ? ' list' : ''), null, 'section-grid');
    grid.setAttribute('role', 'listbox'); // one list per section: its header button stays outside the list
    grid.setAttribute('aria-labelledby', section.plain ? 'open-heading' : 'section-' + hashOf(section.key));
    grid.style.setProperty('--card-width', state.cardWidth + 'px');
    grid.append(...section.entries.map((entry, i) => cardFor(entry, startIndex + i, reusable)));
    box.append(grid);
  }
  return box;
}

function renderTools() {
  // Quick filters: a chip per filter some tab matches (or that is on), with how many.
  const workspace = state.inGroup === null && !state.related && !state.duplicatesView ? currentWorkspace() : null;
  const membership = workspace ? workspaceMembership() : null;
  const inScope = state.tabs.filter((x) => (state.inGroup !== null ? x.groupId === state.inGroup : state.scope === 'all' || x.windowId === state.scope) && (!workspace || membership.has(x, workspace.id))); // (a group view shows its tabs, whatever the window)
  elements.quickFilters.replaceChildren(...Object.entries(FILTERS).map(([id, filter]) => {
    const count = inScope.filter(filter.test).length;
    if (!count && state.filter !== id) return null;
    // Just the icon and how many: the name is the tooltip, and with the count what screen readers say.
    const button = makeElement('button', 'chip', null, 'filter-' + id);
    button.type = 'button';
    button.setAttribute('aria-pressed', String(state.filter === id));
    button.setAttribute('aria-label', translate('chipAria', { name: translate(filter.label), count }));
    button.title = translate(filter.label);
    button.append(svgOf(ICON[filter.icon]));
    button.append(makeElement('span', 'count-badge', String(count), 'filter-count'));
    button.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) setFilter(state.filter === id ? null : id); });
    return button;
  }).filter(Boolean));
  // Merge: pull every other window's tabs into this one. Only with "Show tabs from all windows" on (else the
  // other windows aren't in view), and only while the window list, which has its own, doesn't show.
  elements.mergeButton.hidden = !state.otherWindows.length || !state.allWindows || !elements.windows.hidden || state.inGroup !== null;
  elements.mergeText.textContent = translate('mergeCount', { count: state.otherWindows.length });
  elements.sort.value = state.sort;
  if (elements.sort._fancy) elements.sort._fancy.sync();
  elements.starFilter.setAttribute('aria-pressed', String(state.starOnly));
  const stars = Object.keys(state.stars).length;
  elements.starCount.textContent = String(stars);
  elements.starFilter.setAttribute('aria-label', translate('chipAria', { name: translate('starred'), count: stars }));
  elements.starFilter.title = translate('starred');
  const duplicateCount = duplicates().length;
  elements.duplicatesButton.hidden = duplicateCount === 0 || state.inGroup !== null; // (about every tab, not the group's)
  elements.duplicatesText.textContent = translate('duplicatesButton', { count: duplicateCount });
  elements.duplicatesButton.setAttribute('aria-pressed', String(state.duplicatesView));
  elements.duplicatesButton.title = translate('duplicatesTitle');
  updateSweepButton();
}

// `only` (redraw()): build again just the cards it picks, leaving the others as they are.
function render(only) {
  const previousFocus = focusMark();
  hideTip();
  closeBig();
  const snoozedPart = state.entries.slice(state.openCount, state.openCount + state.snoozeCount);
  const closed = state.entries.slice(state.openCount + state.snoozeCount);

  // The window list first: the cards are sized from the space it leaves. Then the bars (the cards don't
  // depend on them), then the layout is read once (card width, header height) before the cards are built:
  // a read after building them would lay out thousands of new nodes twice.
  layoutHeader();
  renderWindows();
  renderCount();
  renderTools();
  renderActions();
  renderPlayer();
  renderGroupBar();
  renderWorkspaces();
  if (!only) state.cardWidth = Math.floor(cardWidth(state.cardCount));
  elements.body.style.setProperty('--top', topOf() + 'px');
  if (only) redrawCards(only);
  else {
    shotsNext = new Map();
    // The tabs' cards on screen, by their entry: those whose tab shows the same as before are kept (cardFor), so a
    // close, a sort or a filter builds only what changed.
    const reusable = new Map();
    for (const card of document.querySelectorAll('#scroller .card')) if (card._entry) reusable.set(card._entry, card);
    elements.openGrid.classList.toggle('has-groups', state.sections.some((x) => !x.plain));
    let at = 0;
    elements.openGrid.replaceChildren(...state.sections.map((section) => { const box = renderSection(section, at, reusable); if (!section.collapsed) at += section.entries.length; return box; }));
    elements.closedGrid.className = elements.snoozedGrid.className = rowCards() ? 'grid list' : 'grid small';
    elements.snoozedGrid.replaceChildren(...snoozedPart.map((entry, i) => renderCard(entry, i + state.openCount)));
    elements.closedGrid.replaceChildren(...closed.map((entry, i) => renderCard(entry, i + state.openCount + state.snoozeCount)));
    shots = shotsNext; // the screenshots this draw used: the rest can go
    shotsNext = null;
    cardList = [...document.querySelectorAll('#scroller .card')];
  }
  elements.snoozedSection.hidden = snoozedPart.length === 0;
  // While searching, "Recently closed" reaches back 7 days: say so, so nobody expects more.
  // (The section doesn't follow the search, whose results are in the dropdown: "Show more" is what reaches the 7 days.)
  elements.closedHeading.textContent = state.starOnly ? translate('starredNotOpen') : state.closedMore ? translate('closedSearchHeading') : translate('recentlyClosed');
  // Nothing found: say what Enter does with the text (open it as an address, or search the web for it).
  const trimmedQuery = state.query.trim();
  // A workspace none of whose tabs shows here: its closed tabs follow (choose one, or open them all), its open tabs are in
  // another window (some of them, the closed ones following), they are all snoozed, or it has none yet (how to give it
  // some: renderWorkspaceEmpty).
  const shownWorkspace = state.inGroup === null && !state.related && !state.duplicatesView && !trimmedQuery && !state.filter && !state.starOnly ? currentWorkspace() : null;
  const workspaceOpen = !!shownWorkspace && workspaceMembership().isOpen(shownWorkspace.id);
  const workspaceBare = !!shownWorkspace && !workspaceOpen && !shownWorkspace.tabs.length;
  // (one shown that isn't in use, closed: its note says why, over its closed tabs)
  const looked = !!shownWorkspace && !workspaceOpen && state.memberCount > 0 && !!state.workspaceLook && state.workspaceLook.id === shownWorkspace.id;
  renderWorkspaceNote(looked ? shownWorkspace : null);
  elements.openEmpty.textContent = shownWorkspace
    ? translate(state.memberCount ? (workspaceOpen ? 'workspaceSomeElsewhere' : 'workspaceNotOpen') : workspaceOpen ? 'workspaceElsewhere' : 'workspaceSnoozed', { name: workspaceLabel(shownWorkspace) })
    : state.starOnly && !trimmedQuery ? translate('noStarredOpen')
    : trimmedQuery && !state.entries.length ? (asUrl(trimmedQuery) ? translate('enterOpen', { address: trimmedQuery }) : translate('enterSearch', { text: trimmedQuery }))
    : trimmedQuery ? translate('noMatchShift') : translate('noMatch');
  elements.openEmpty.hidden = state.matchCount > 0 || workspaceBare || looked;
  renderWorkspaceEmpty(workspaceBare && state.matchCount === 0 ? shownWorkspace : null);
  elements.closedSection.hidden = closed.length === 0;
  // "Show more" when Recently closed holds more than it shows (and "Show fewer" once it shows them).
  elements.closedMore.hidden = state.starOnly || !(state.closedMore ? state.closed.length > LIMITS.RECENTLY_CLOSED : state.closed.length > closed.length);
  elements.closedMore.textContent = translate(state.closedMore ? 'closedFewer' : 'closedMore');
  elements.closedMore.setAttribute('aria-expanded', String(state.closedMore));

  renderDropdown();
  markHits();
  searchPlaceholder();
  select(state.selected, { scroll: true });
  if (state.palette) renderPalette(); // what it offers follows the tabs (the current one, duplicates, windows...)
  refocus(previousFocus);
  if (state.jump) paintJump(); // (on the cards built again too)
  requestAnimationFrame(tipTruncated);
}
// Build again the cards `only` picks (same entries, same places): a tick, a star, mute, a new preview.
function redrawCards(only) {
  state.entries.forEach((entry, i) => {
    if (!only(entry)) return;
    const old = cardAt(i);
    if (!old) return;
    if (entry.kind === 'tab') entry.preview = state.previews[entry.tab.id] || null; // as derive() hands it out
    else if (entry.kind === 'member') entry.preview = state.memberPreviews[normalizeUrl(entry.url)] || null;
    const card = renderCard(entry, i);
    old.replaceWith(card);
    cardList[i] = card;
  });
}
// After a change of layout only (Alt let go shows the search box, the window was resized): the cards are
// built again only when their width changes.
function relayout() {
  if (Math.floor(cardWidth(state.cardCount)) !== state.cardWidth) render();
  else redraw(null);
}
// Draw again after a change that keeps the same cards in the same order (refresh() otherwise): the cards
// `only` picks (none when null) are built again, everything around them as render() does.
function redraw(only, { keepKey } = {}) {
  if (keepKey) { const i = state.entries.findIndex((entry) => entry.key === keepKey); state.selected = i >= 0 ? i : 0; }
  deriveSearch(); // the dropdown's rows carry previews too
  deriveHits();
  render(only || (() => false));
}

// A redraw replaces the buttons it draws (chips, section headers, windows, the actions bar): put the focus
// back on the same one, found by its testid and place, so pressing one with the keyboard doesn't drop the
// focus (Tab would then start again from the top). If it is gone, the search box.
function focusMark() {
  const focusedElement = document.activeElement;
  if (!focusedElement || focusedElement === elements.search || !elements.app.contains(focusedElement) || !focusedElement.dataset.testid) return null;
  const same = [...elements.app.querySelectorAll(`[data-testid="${focusedElement.dataset.testid}"]`)];
  return { f: focusedElement, id: focusedElement.dataset.testid, nth: same.indexOf(focusedElement) };
}
function refocus(savedFocus) {
  if (!savedFocus || savedFocus.f.isConnected) return;
  const same = elements.app.querySelectorAll(`[data-testid="${savedFocus.id}"]`);
  const matchedElement = same[Math.min(savedFocus.nth, same.length - 1)];
  (matchedElement && matchedElement.tabIndex >= 0 && !matchedElement.closest('[hidden]') ? matchedElement : elements.search).focus({ preventScroll: true });
}

// The count in the search box: how many tabs are shown, or how many open and closed tabs the search found.
function renderCount() {
  elements.count.textContent = state.query.trim() ? translate('countSearch', { open: state.found.length, closed: state.foundClosed.length }) : translate('tabs', { count: state.matchCount });
}

// Text cut short with "…" gets its full wording as a tooltip.
function tipTruncated() {
  for (const element of document.querySelectorAll('.group-name, .host, .window-label')) {
    if (element.scrollWidth > element.clientWidth + 1) element.title = element.textContent; else if (element.title === element.textContent) element.removeAttribute('title');
  }
}

// The header wraps on a narrow window: below 1100 px the media player gets its own row under the search box
// (and as wide), below 900 px the buttons around them show only their icons. The card area follows its height (setTop).
const NARROW_WIDTH = 1100, TIGHT_WIDTH = 900;
function layoutHeader(width = window.innerWidth) {
  elements.bar.classList.toggle('narrow', width < NARROW_WIDTH);
  elements.bar.classList.toggle('tight', width < TIGHT_WIDTH);
}

// The card area starts below the header, the toolbar, the alert bar and the quick-actions bar (if shown).
const topOf = () => elements.bar.offsetHeight + elements.tools.offsetHeight + (elements.alert.hidden ? 0 : elements.alert.offsetHeight + 4); // the actions pill floats: not counted
function setTop() {
  elements.body.style.setProperty('--top', topOf() + 'px');
}

function toTop() { elements.scroller.scrollTop = 0; }
function refresh({ keepKey } = {}) {
  const previousKey = keepKey || (state.entries[state.selected] || {}).key;
  derive();
  const i = state.entries.findIndex((entry) => entry.key === cardKey(previousKey)); // (a tab now in a tile: the tile)
  state.selected = i >= 0 ? i : 0;
  render();
}

// -------------------------------------------------------------- selection
// The cards on screen in state.entries order (render() and redrawCards() keep it), and the one marked selected
// and the list that points at it: a hover only touches the card it leaves and the one it reaches.
let cardList = [], selectedCard = null, selectedList = null;
function cardAt(i) {
  let card = cardList[i];
  if (!card || !card.isConnected || card._i !== i) { cardList = [...document.querySelectorAll('#scroller .card')]; card = cardList[i]; } // (not the archive overlay's)
  return card || null;
}
function select(i, { scroll = true } = {}) {
  const entryCount = state.entries.length;
  if (!entryCount) { state.selected = 0; return syncCombo(); }
  state.selected = ((i % entryCount) + entryCount) % entryCount;
  const currentCard = cardAt(state.selected);
  if (!selectedCard || !selectedCard.isConnected) { // drawn some other way: check them all, as once
    document.querySelectorAll('#scroller .card').forEach((card) => card.setAttribute('aria-selected', String(card === currentCard)));
    document.querySelectorAll('#scroller [role=listbox]').forEach((listElement) => listElement.removeAttribute('aria-activedescendant'));
    selectedList = null;
  } else if (selectedCard !== currentCard) selectedCard.setAttribute('aria-selected', 'false');
  if (currentCard) currentCard.setAttribute('aria-selected', 'true');
  selectedCard = currentCard;
  syncCombo();
  if (!currentCard) return;
  const list = currentCard.closest('[role=listbox]');
  if (selectedList && selectedList !== list) selectedList.removeAttribute('aria-activedescendant');
  list.setAttribute('aria-activedescendant', currentCard.id);
  selectedList = list;
  if (scroll) currentCard.scrollIntoView({ block: 'nearest' });
}
// The search box is a combobox: the focus stays in it, so screen readers follow its aria-activedescendant,
// the dropdown's highlighted row while that shows, else the selected card.
function syncCombo() {
  const row = document.querySelector('.dropdown') && document.getElementById('dropdown-' + state.dropdown.highlighted);
  elements.search.setAttribute('aria-expanded', String(!!row));
  const currentCard = row || cardAt(state.selected);
  if (currentCard) elements.search.setAttribute('aria-activedescendant', currentCard.id);
  else elements.search.removeAttribute('aria-activedescendant');
}

// Alt+Q / Tab cycle through open tabs only; arrows can reach "Recently closed".
// The sort orders the cards on screen, so this follows recent use (like Alt+Tab), not screen order.
// Alt+Q / Alt+W, the wheel while holding Alt, and Tab step through the open tabs in the order the cards
// are shown (pinned first, then the chosen sort), wrapping around at the ends: d = +1 is the next card,
// -1 the one before. From the selected card, or from the current tab when something else is selected.
function stepKey(from, direction) {
  // every open tab the filters show (collapsed ones too), as Alt+Q / Alt+W step (derive); a group tile stands for its tabs
  const list = (state.steps || state.matches).map((entry) => entry.key);
  const count = list.length;
  if (!count) return null;
  let here = list.indexOf(from && cardKey(from));
  if (here < 0) here = list.indexOf(cardKey('t' + CONTEXT.sourceTab));
  if (here < 0) here = direction > 0 ? -1 : count;
  return list[(((here + direction) % count) + count) % count];
}
function cycle(direction) {
  const currentEntry = state.entries[state.selected];
  const step = stepFrom(currentEntry && (currentEntry.kind === 'tab' || currentEntry.kind === 'group') ? currentEntry.key : null, direction);
  if (step.leave) return refresh({ keepKey: stepOutOfGroup(direction) });
  if (step.key) selectKey(step.key);
}
// Where a step goes from the card `from` (d = +1 next, -1 previous). Among all the cards a group is its tile, one
// step like any card (letting go of Alt on it opens it: choose). In the group view, the group's tabs; past its
// first or last one the step leaves the group: { leave: true } (stepOutOfGroup goes on from there).
// Settings -> "Alt+Q / Alt+W go round inside a group": they wrap at its ends instead of stepping out.
function stepFrom(from, direction) {
  if (state.inGroup === null) return { key: stepKey(from, direction) };
  const list = (state.steps || state.matches).map((entry) => entry.key);
  if (!list.length) return { leave: true };
  let here = list.indexOf(from);
  if (here < 0) here = list.indexOf('t' + CONTEXT.sourceTab);
  const to = here < 0 ? (direction > 0 ? 0 : list.length - 1) : here + direction;
  if (preference('groupWrap')) return { key: list[((to % list.length) + list.length) % list.length] };
  return to >= 0 && to < list.length ? { key: list[to] } : { leave: true };
}
// Out of the group view by a step past its ends: the step lands on the card before or after the group's tile among
// all the cards, which may be another group's tile (not opened: only letting go of Alt there does). Returns that
// card's key. The group stays remembered (Esc then still finds it next time); switching to a tab outside it leaves
// it at the next open (boot), and opening another group replaces it.
function stepOutOfGroup(direction) {
  const id = state.inGroup;
  state.group = null;
  state.leftGroup = id; // (a reload this open doesn't bring it back)
  derive();
  const list = (state.steps || state.matches).map((entry) => entry.key);
  if (!list.length) return null;
  const at = list.indexOf('g' + id);
  return at < 0 ? list[direction > 0 ? 0 : list.length - 1] : list[(((at + direction) % list.length) + list.length) % list.length];
}

// Select an open tab by key; if it sits in a collapsed section, open that section for this visit.
function selectKey(key) {
  key = cardKey(key);
  let i = state.entries.findIndex((entry) => entry.key === key);
  if (i < 0) {
    const entry = state.mruOrder.find((x) => x.key === key);
    if (!entry || !entry.section) return;
    state.peek.add(entry.section);
    refresh({ keepKey: key });
    return;
  }
  select(i);
}

// ← / → by where they point on screen: +1 toward the next card. Right-to-left (Arabic, Hebrew), the next one is on the left.
const ahead = (arrowKey) => ((arrowKey === 'ArrowRight') !== isRtl() ? 1 : -1);
function moveSpatial(deltaX, deltaY) {
  const cards = [...document.querySelectorAll('#scroller .card')];
  if (!cards[state.selected]) return;
  if (deltaX) return select(state.selected + deltaX);
  const best = cardToward(cards, state.selected, deltaY);
  if (best >= 0) select(best);
}
// PgUp / PgDn: about a screen up or down, in the same column (as far as ↑ / ↓ steps go in one screen).
function movePage(deltaY) {
  const cards = [...document.querySelectorAll('#scroller .card')];
  if (!cards[state.selected]) return;
  const top = cards[state.selected].getBoundingClientRect().top, height = elements.scroller.clientHeight;
  let at = state.selected;
  for (let next = cardToward(cards, at, deltaY); next >= 0; next = cardToward(cards, at, deltaY)) {
    at = next;
    if (Math.abs(cards[at].getBoundingClientRect().top - top) >= height * 0.8) break;
  }
  select(at);
}
// The card above (dy < 0) or below (dy > 0) cards[from]: the nearest row that way, the closest across. -1 if none.
function cardToward(cards, from, deltaY) {
  const fromBounds = cards[from].getBoundingClientRect();
  const centerX = fromBounds.left + fromBounds.width / 2;
  let best = -1, bestScore = Infinity;
  cards.forEach((card, index) => {
    if (index === from) return;
    const bounds = card.getBoundingClientRect();
    const gap = deltaY > 0 ? bounds.top - fromBounds.bottom : fromBounds.top - bounds.bottom;
    if (gap < -4) return; // not in that direction
    const score = gap * 4 + Math.abs(bounds.left + bounds.width / 2 - centerX);
    if (score < bestScore) { bestScore = score; best = index; }
  });
  return best;
}

function toggleSection(key) {
  if (state.collapsed.has(key) && !state.peek.has(key)) state.collapsed.delete(key);
  else { state.collapsed.add(key); state.peek.delete(key); }
  updateView({ collapsed: [...state.collapsed] }).catch(() => {});
  refresh();
}

function setSort(sort) {
  if (sort === state.sort) return;
  state.sort = sort;
  updateView({ sort }).catch(() => {});
  toTop();
  refresh(); // (last: it scrolls the selected card into view)
}

function setFilter(id) {
  state.filter = id;
  state.selected = 0;
  refresh({ keepKey: '-' });
  toTop();
}

function toggleStarFilter() {
  state.starOnly = !state.starOnly;
  state.selected = 0;
  refresh({ keepKey: '-' });
  toTop();
}

// Whether Windowful tabs can keep a star or a note for this address (it keeps them by address, up to a length).
const canKeep = (url) => { const key = normalizeUrl(url); return !!key && key.length <= LIMITS.MAX_URL_KEY; };
async function star(entry) {
  if (!entry || !entry.url || (entry.item && entry.item.kind === 'window')) return;
  if (!canKeep(entry.url)) return toast(translate('urlTooLong'));
  const on = await toggleStar(entry.url, entry.tab ? entry.tab.title : entry.item.title).catch(() => null);
  if (on === null || state.done) return;
  state.stars = await getStars().catch(() => state.stars);
  if (on) await loadStarPreviews();
  // Unstarring a starred-not-open card removes it from the list: keep the selection near it.
  const i = state.entries.indexOf(entry);
  // (Starred in the history or bookmarks view: not a card, so the selection stays where it is.)
  const next = i < 0 ? state.entries[state.selected] : !on && entry.kind === 'star' ? [state.entries[i + 1], state.entries[i - 1]].find((candidate) => candidate && candidate !== entry) : entry;
  // Only the Starred filter shows or hides cards by their star: else just the cards of that page change.
  const key = normalizeUrl(entry.url);
  if (state.starOnly) refresh({ keepKey: next && next.key });
  else redraw((candidate) => normalizeUrl(candidate.kind === 'tab' ? urlOf(candidate.tab) : candidate.item ? candidate.item.url : '') === key, { keepKey: next && next.key });
}

// Take one tab's preview now. Showing a tab in the window the overlay sits in hides the page the
// overlay lives on (which closes it), so then the background opens the switcher again afterwards.
async function captureOne(entry) {
  if (!entry || entry.kind !== 'tab' || state.capturing || state.done || !canCapture(entry.tab)) return;
  const tab = entry.tab;
  const leaves = CONTEXT.mode === 'overlay' && tab.windowId === CONTEXT.sourceWindow;
  if (leaves) {
    await setResume({ query: state.query, scope: state.scope, starred: state.starOnly, filter: state.filter, key: entry.key }).catch(() => {});
    chrome.runtime.sendMessage({ type: MESSAGE.CAPTURE_ONE, tabId: tab.id, reopen: CONTEXT.sourceTab }).catch(() => {});
    return finish('switch');
  }
  state.capturing = tab.id;
  asking = true; // the tab switch may move focus for a moment: don't close
  refresh({ keepKey: entry.key });
  try { await chrome.runtime.sendMessage({ type: MESSAGE.CAPTURE_ONE, tabId: tab.id }); } catch {}
  asking = false;
  state.capturing = null;
  if (state.done) return;
  window.focus();
  const fetchedPreviews = await readPreviews([urlOf(tab)]).catch(() => ({}));
  const preview = fetchedPreviews[normalizeUrl(urlOf(tab))];
  if (preview) state.previews[tab.id] = preview;
  else { // Chrome refused (or the page never finished loading): say so instead of doing nothing
    state.noCapture = await getNoCapture().catch(() => state.noCapture);
    toast(translate(state.noCapture.has(normalizeUrl(urlOf(tab))) ? 'captureBlocked' : 'captureFailed'));
  }
  refresh({ keepKey: entry.key });
}

function setScope(scope) {
  state.scope = scope;
  state.selected = 0;
  refresh({ keepKey: '-' });
  toTop();
}
function cycleScope(direction) {
  if (state.windows.length < 2 || state.inGroup !== null) return; // (a group view hides the window list)
  const scopeIds = ['all', ...state.windows.map((windowEntry) => windowEntry.id)];
  const i = scopeIds.indexOf(state.scope);
  setScope(scopeIds[(((i + direction) % scopeIds.length) + scopeIds.length) % scopeIds.length]);
}

// ---- jump letters (Alt+J, the palette, Alt+Shift+J on a page): a letter or two on every card, big over its picture, and
// typing them goes to that card at once, as Enter would. The cards on screen get theirs first (one letter while they can),
// then the rest in their order, the current tab last; while searching, only the cards that match. Home-row letters first,
// and a letter that starts two-letter labels is never a label of its own, so a label is done the moment it is typed.
// Backspace takes back a letter; Esc, Alt+J, a click, or any other key ends them (that key then does what it does). The
// search box takes no letters meanwhile. Drawn in one pass over the cards (a badge in each, html.jumping): none is built
// again for it.
const JUMP_LETTERS = 'asdfjklghertuiwoqpcvnmxzby';
// `count` labels, shortest first: single letters while they last, then pairs (26 × 26 at most: more cards get none).
function jumpLabels(count) {
  const letters = [...JUMP_LETTERS], size = letters.length;
  const singles = count <= size ? count : Math.max(0, Math.floor((size * size - count) / (size - 1)));
  const out = letters.slice(0, singles);
  for (const first of letters.slice(singles)) for (const second of letters) { if (out.length >= count) return out; out.push(first + second); }
  return out;
}
// Give the cards their letters (state.jump.labels: card key -> letters). False when there is no card to give them to.
function labelJump() {
  const jump = state.jump;
  const view = elements.scroller.getBoundingClientRect();
  const onScreen = new Set();
  for (const card of document.querySelectorAll('#scroller .card')) { const bounds = card.getBoundingClientRect(); if (bounds.height > 0 && bounds.bottom > view.top && bounds.top < view.bottom) onScreen.add(card._i); }
  const rank = ({ entry, i }) => (entry.kind === 'tab' && entry.tab.id === CONTEXT.sourceTab ? 2 : onScreen.has(i) ? 0 : 1);
  const order = state.entries.map((entry, i) => ({ entry, i })).filter(({ entry }) => !state.hits || state.hits.has(entry.key)).sort((first, second) => rank(first) - rank(second) || first.i - second.i);
  const labels = jumpLabels(order.length);
  jump.labels = new Map(labels.map((label, i) => [order[i].entry.key, label]));
  jump.keys = state.entries.map((entry) => entry.key).join('\u0001');
  return labels.length > 0;
}
function startJump() {
  if (state.done || state.jump || topLayer()) return; // (not under a dialog, Settings, a view...)
  closePops();
  hideTip();
  stopHolding(); // (letting go of Alt must not switch now)
  state.dropdown.hidden = true; // the cards, not the search's results
  renderDropdown();
  state.jump = { labels: new Map(), typed: '', keys: '' };
  if (!labelJump()) { state.jump = null; return toast(translate('jumpNone')); }
  document.documentElement.classList.add('jumping');
  const hint = makeElement('div', 'jump-hint', null, 'jump-hint');
  hint.setAttribute('aria-hidden', 'true'); // (the live region says it)
  hint.append(makeElement('span', '', translate('jumpHint'), 'jump-hint-text'), makeElement('kbd', '', null, 'jump-hint-typed'));
  elements.app.append(hint);
  paintJump();
  elements.live.textContent = translate('jumpHint');
}
function endJump() {
  if (!state.jump) return;
  state.jump = null;
  document.documentElement.classList.remove('jumping');
  document.querySelectorAll('#scroller .jump-label, .jump-hint').forEach((node) => node.remove());
  document.querySelectorAll('#scroller .jump-miss').forEach((card) => card.classList.remove('jump-miss'));
}
// Each card's badge: its letters (those typed so far faded); a card whose letters don't start with them steps back. When
// other cards show than those the letters were given to (a tab closed meanwhile) and none is typed yet, they are given again.
function paintJump() {
  const jump = state.jump;
  if (!jump.typed && state.entries.map((entry) => entry.key).join('\u0001') !== jump.keys) labelJump();
  for (const card of document.querySelectorAll('#scroller .card')) {
    const entry = state.entries[card._i];
    const label = entry && jump.labels.get(entry.key);
    let badge = card.querySelector(':scope > .jump-label');
    const shown = !!label && label.startsWith(jump.typed);
    card.classList.toggle('jump-miss', !shown);
    if (!shown) { if (badge) badge.remove(); continue; }
    if (!badge) { badge = makeElement('span', 'jump-label', null, 'card-jump'); card.append(badge); }
    badge.replaceChildren(...(jump.typed ? [makeElement('span', 'jump-typed', jump.typed, 'card-jump-typed')] : []), label.slice(jump.typed.length));
  }
  const typed = document.querySelector('.jump-hint kbd');
  if (typed) { typed.textContent = jump.typed.toUpperCase(); typed.hidden = !jump.typed; }
}
// The letter a key types for a label: its character, else (a keyboard in another alphabet: Greek, Russian, Hebrew...) the
// letter at its place on an English one. '' for any other key.
function jumpLetter(event) {
  if (event.ctrlKey || event.metaKey) return '';
  const character = event.key.length === 1 ? event.key.toLowerCase() : '';
  if (character && JUMP_LETTERS.includes(character)) return character;
  const place = /^Key([A-Z])$/.exec(event.code || '');
  return place && JUMP_LETTERS.includes(place[1].toLowerCase()) ? place[1].toLowerCase() : '';
}
// The keyboard while the letters show: true when the key was theirs. Any other key ends them, and goes on as usual.
function jumpKey(event) {
  const key = event.key;
  if (MODIFIERS.has(key) || key === 'Shift') return true; // (Alt or Shift on its own: still jumping)
  const altOnly = event.altKey && !event.ctrlKey && !event.metaKey;
  if (key === 'Escape' || (altOnly && event.code === 'KeyJ')) { event.preventDefault(); event.stopPropagation(); if (!event.repeat) endJump(); return true; }
  if (key === 'Backspace' && !event.altKey && !event.ctrlKey && !event.metaKey) {
    event.preventDefault();
    if (state.jump.typed) { state.jump.typed = state.jump.typed.slice(0, -1); paintJump(); }
    return true;
  }
  const letter = jumpLetter(event);
  if (letter && !(altOnly && /^Key[QWE]$/.test(event.code))) { event.preventDefault(); event.stopPropagation(); if (!event.repeat) jumpTo(letter); return true; } // (Alt+Q / W / E: still the switcher's own)
  endJump();
  return false;
}
// One more letter: the card whose label it completes is chosen; one some labels go on with is kept; any other is ignored
// (the hint shakes).
function jumpTo(letter) {
  const jump = state.jump, typed = jump.typed + letter;
  let target = null, more = false;
  for (const [key, label] of jump.labels) { if (label === typed) target = key; else if (label.startsWith(typed)) more = true; }
  if (target === null) {
    if (more) { jump.typed = typed; return paintJump(); }
    const hint = document.querySelector('.jump-hint');
    if (hint) { hint.classList.remove('nope'); void hint.offsetWidth; hint.classList.add('nope'); } // (the reflow starts its shake again)
    return;
  }
  const i = state.entries.findIndex((entry) => entry.key === target);
  endJump();
  if (i < 0) return;
  if (!keysAllowed()) return finish('cancel');
  select(i);
  choose(i);
}

// ---------------------------------------------------------------- actions
// Single exit path, runs at most once. `reason` tells the background what
// to do with focus: 'cancel' puts the original window back in front.
async function finish(reason) {
  if (state.done || !launched) return; // (a prepared frame was never open)
  state.done = true;
  if (editorSaves.size) await saveEditorsNow(); // (a name typed in Settings a moment ago: closing takes the page away)
  if (state.toSleep.size) chrome.runtime.sendMessage({ type: MESSAGE.SLEEP, tabIds: [...state.toSleep] }).catch(() => {});
  chrome.runtime.sendMessage({
    type: MESSAGE.CLOSED, reason, sourceTab: CONTEXT.sourceTab, window: CONTEXT.sourceWindow, state: CONTEXT.sourceState, launch: CONTEXT.token,
  }).catch(() => {});
  if (CONTEXT.mode === 'overlay') {
    // Target '*': the host page's origin isn't known here, and the message carries nothing but "close" and the
    // name of the launch that is over (used up by now), so a page that runs that launch late doesn't show it.
    parent.postMessage({ tabazing: FRAME_MESSAGE.CLOSE, token: CONTEXT.token }, '*');
  } else {
    if (reason === 'cancel') {
      try { await chrome.windows.update(CONTEXT.sourceWindow, { focused: true }); } catch {}
    }
    window.close();
  }
}

async function choose(i) {
  const entry = state.entries[i];
  if (state.done || !entry) return;
  if (entry.kind === 'group') return enterGroup(entry.group.id); // its tabs, and Windowful tabs stays
  if (entry.kind === 'member') return openMembers(entry.workspaceId, [entry.member.id]); // a workspace's closed tab: opened again, in its window
  try {
    if (entry.kind === 'snoozed') { // wake it now, pinned or in its group as it was (as its alarm would)
      const snooze = entry.item.snooze;
      await removeSnoozed([entry.item.id]).catch(() => {});
      if (CONTEXT.mode === 'window') await chrome.windows.update(CONTEXT.sourceWindow, { focused: true }).catch(() => {});
      const tab = await chrome.tabs.create({ url: entry.item.url, windowId: CONTEXT.sourceWindow, active: true, pinned: !!snooze.pinned });
      if (snooze.group && !snooze.pinned) await putInGroup([tab.id], snooze.group, CONTEXT.sourceWindow).catch(() => {});
      return finish('switch');
    }
    if (entry.kind === 'star') { // a starred page that isn't open: open it
      if (CONTEXT.mode === 'window') await chrome.windows.update(CONTEXT.sourceWindow, { focused: true }).catch(() => {});
      await chrome.tabs.create({ url: entry.item.url, windowId: CONTEXT.sourceWindow, active: true });
      return finish('switch');
    }
    if (entry.kind === 'tab') return await switchToTab(entry.tab);
    // Recently closed: restore into the window the user came from.
    if (CONTEXT.mode === 'window') await chrome.windows.update(CONTEXT.sourceWindow, { focused: true }).catch(() => {});
    const item = entry.item;
    if (item.session) await chrome.sessions.restore((item.session.tab || item.session.window).sessionId);
    else await reopenPage(item, { active: true }); // from our own log: reopen the page (in its group)
    return finish('restore');
  } catch (error) {
    console.warn('[Windowful tabs] could not open entry:', error && error.message);
    finish('cancel');
  }
}

// Into a tab group (its tile): the cards show only its tabs, remembered for every open until it is left. Its first
// card is selected, as shown (by recent use: the current tab when it is in the group, else the one used last).
async function enterGroup(id) {
  if (state.done || !state.groups.has(id)) return;
  stopHolding();
  closePops();
  state.group = id;
  state.leftGroup = null;
  // A filter none of its tabs pass would show an empty group: it goes (so does the duplicates view).
  const groupTabs = state.tabs.filter((x) => x.groupId === id);
  if (state.filter && !groupTabs.some(FILTERS[state.filter].test)) state.filter = null;
  if (state.starOnly && !groupTabs.some((x) => isStarred(urlOf(x)))) state.starOnly = false;
  state.duplicatesView = false;
  elements.search.value = state.query = ''; // the group's cards, none of them dimmed
  state.searchSource = 'all';
  state.dropdown.hidden = true;
  await setGroup(id).catch(() => {});
  if (state.done) return;
  refresh({ keepKey: '-' }); // (no card has that key: the first is selected)
  toTop();
  elements.search.focus({ preventScroll: true });
  elements.live.textContent = translate('groupEntered', { name: groupName(state.groups.get(id)), tabs: translate('tabs', { count: state.matchCount }) });
}
// Out of the group view, back to every tab, with the group's tile selected.
async function leaveGroup() {
  if (state.done || state.group === null) return;
  const id = state.group;
  state.group = null;
  await setGroup(null).catch(() => {});
  if (state.done) return;
  refresh({ keepKey: 'g' + id });
  elements.search.focus({ preventScroll: true });
  elements.live.textContent = translate('groupLeft');
}

// Show an open tab and close the switcher (a card, or "Go to tab" in the media list). Rejects when Chrome can't.
async function switchToTab(tab) {
  if (tab.id === CONTEXT.sourceTab && CONTEXT.mode === 'overlay') return finish('cancel');
  await chrome.tabs.update(tab.id, { active: true });
  if (CONTEXT.mode === 'window' || tab.windowId !== CONTEXT.sourceWindow) {
    await chrome.windows.update(tab.windowId, { focused: true });
  }
  return finish('switch');
}


// Del, × (`way`: 'click') or a middle-click on a card.
async function closeTab(entry, way = 'key') {
  if (entry && entry.kind === 'star') return star(entry); // Del on a starred, not-open page unstars it
  if (entry && entry.kind === 'closed') return forgetClosed(entry); // Del on a recently closed one: off the list (Undo puts it back)
  if (entry && entry.kind === 'member') return memberRemoveHeld(entry, way) ? undefined : removeMemberCard(entry); // Del / × on a workspace's closed tab: out of the workspace (Undo puts it back)
  if (entry && (entry.kind === 'group' || entry.kind === 'tab')) deleteRun = { at: performance.now(), key: null };
  if (entry && entry.kind === 'group') return closeMany(groupEntry(entry.group).tabs); // Del or middle-click on a tile: all the group's tabs, also those a filter hides (Undo brings them back, in their group)
  if (entry && entry.kind === 'snoozed') { // Del / × on a snoozed tab: cancel the snooze (Undo snoozes it again)
    const i = state.entries.indexOf(entry);
    const next = [state.entries[i + 1], state.entries[i - 1]].find((candidate) => candidate && candidate !== entry);
    state.snoozed = await removeSnoozed([entry.item.id]).catch(() => state.snoozed);
    toast(translate('snoozeCancelled'), null, { label: translate('undo'), run: async () => { state.snoozed = await addSnoozed([entry.item.snooze]).catch(() => state.snoozed); await afterClosedChange(entry.key); } });
    return refresh({ keepKey: next && next.key });
  }
  if (!entry || entry.kind !== 'tab' || state.done) return;
  const id = entry.tab.id;
  const i = state.entries.indexOf(entry);
  const neighbour = [state.entries[i + 1], state.entries[i - 1]].find((candidate) => candidate && candidate.kind === 'tab');
  const undo = undoRecord([entry.tab]);
  try { await chrome.tabs.remove(id); } catch { return; }
  if (id === CONTEXT.sourceTab && CONTEXT.mode === 'overlay') return; // overlay closes with its tab
  forgetTab(id, neighbour && neighbour.key);
  pushUndo(undo);
  // Give Chrome a moment to add it to "Recently closed", then show it there.
  setTimeout(async () => { await loadClosed(); if (!state.done) refresh(); }, 200);
}

function forgetTab(id, keepKey) { forgetTabs([id], keepKey); }
// Many at once (archived, snoozed...): drawn again once, not once per tab.
function forgetTabs(ids, keepKey) {
  let gone = false;
  for (const id of ids) {
    const tab = state.tabs.find((x) => x.id === id);
    if (!tab && state.workspaceOthers.some((x) => x.id === id)) { // another window's (a workspace's tab may be closed now)
      state.workspaceOthers = state.workspaceOthers.filter((x) => x.id !== id);
      gone = true;
    }
    if (!tab) continue;
    gone = true;
    keepKey = dropTab(tab, keepKey);
  }
  if (gone) refresh({ keepKey });
}
// Out of state.tabs (and the windows' counts); `keepKey`, the card to select after, is worked out when none was given.
function dropTab(tab, keepKey) {
  const id = tab.id;
  // The tabs after it in its window move up one (keeps "By order", and undo's positions, right).
  state.tabs.forEach((x) => { if (x.windowId === tab.windowId && x.index > tab.index) x.index--; });
  // Chrome's onRemoved can arrive before our own close call returns (and tabs close from elsewhere too):
  // if the tab that goes is the selected one, select its neighbour, so the view stays where it is
  // instead of jumping back to the first card.
  // (A group's tile goes with its last tab.)
  const goes = (entry) => (entry.kind === 'tab' && entry.tab.id === id)
    || (entry.kind === 'group' && entry.tabs.some((x) => x.id === id) && entry.tabs.every((x) => x.id === id || !state.tabs.some((y) => y.id === x.id)));
  const i = state.entries.findIndex(goes);
  if (!keepKey && i >= 0 && i === state.selected) {
    const next = [state.entries[i + 1], state.entries[i - 1]].find((entry) => entry && (entry.kind === 'tab' || entry.kind === 'group'));
    keepKey = next && next.key;
  }
  state.tabs = state.tabs.filter((x) => x.id !== id);
  state.picked.delete(id);
  state.windows = state.windows
    .map((windowEntry) => (windowEntry.id === tab.windowId ? { ...windowEntry, count: windowEntry.count - 1 } : windowEntry))
    .filter((windowEntry) => windowEntry.count > 0);
  return keepKey;
}

// ------------------------------------------------------------ quick actions
// Tick tabs (the box on a card, Ctrl/Cmd+click, Shift+click for a range, or "Select all" while
// searching), then act on all of them at once. With nothing ticked, the bar acts on every tab the
// search found. Everything here only calls Chrome's own tab APIs.
// `on`: true, false, or 'mixed' (a group tile with some of its tabs ticked).
function pickBox(entry, on) {
  const button = makeElement('button', 'pick' + (on === true ? ' on' : on === 'mixed' ? ' mixed' : ''), null, 'card-pick');
  button.type = 'button';
  button.setAttribute('role', 'checkbox');
  button.setAttribute('aria-checked', String(on));
  button.setAttribute('aria-label', translate('pickAria'));
  button.title = translate('pickTitle');
  button.append(svgOf(ICON.check));
  button.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) pick(entry, { range: event.shiftKey }); });
  return button;
}
function pick(entry, { range = false } = {}) {
  state.shiftBase = null; // a tick by hand ends a run of Shift+arrows
  if (entry.kind === 'group') { // a tile: all of its tabs, or (all ticked already) none of them
    const before = new Set(state.picked);
    const tabIds = entry.tabs.map((x) => x.id);
    const all = tabIds.every((x) => state.picked.has(x));
    tabIds.forEach((x) => (all ? state.picked.delete(x) : state.picked.add(x)));
    state.lastPick = null;
    return redraw(tickChanged(before), { keepKey: entry.key });
  }
  const id = entry.tab.id;
  const inRange = range && state.lastPick !== null ? rangeIds(state.lastPick, id) : null;
  const before = new Set(state.picked);
  if (inRange) inRange.forEach((x) => state.picked.add(x));
  else if (state.picked.has(id)) state.picked.delete(id);
  else state.picked.add(id);
  state.lastPick = id;
  redraw(tickChanged(before), { keepKey: entry.key }); // only the cards that changed
}
const pickPool = () => (state.query.trim() ? state.found : state.matches); // what "Select all" ticks: the search's matches, or the cards
// (Ticks don't change which cards show: only the ticked or unticked ones are drawn again.)
// (A group tile shows its tabs' ticks: all of them ticked, or some.)
function selectAll() { const before = new Set(state.picked); state.shiftBase = null; pickPool().forEach((entry) => state.picked.add(entry.tab.id)); redraw(tickChanged(before)); }
function clearPicks() { const before = new Set(state.picked); state.picked.clear(); state.lastPick = null; state.shiftBase = null; redraw(tickChanged(before)); }
// Shift+arrows: tick from the card the run started on to the one the arrow reaches, like a file list. The run
// keeps the ticks there were before it and lays its range over them, so stepping back shrinks the range again.
function extendPick(key) {
  const from = state.entries[state.selected];
  if (!from) return;
  const across = key === 'ArrowRight' || key === 'ArrowLeft';
  if (across && !state.entries[state.selected + ahead(key)]) return; // at the first or last card: the range stays (no wrapping round)
  if (from.kind === 'tab' && !state.shiftBase) { state.shiftBase = new Set(state.picked); state.lastPick = from.tab.id; }
  if (across) moveSpatial(ahead(key), 0);
  else moveSpatial(0, key === 'ArrowDown' ? 1 : -1);
  const to = state.entries[state.selected];
  if (from.kind !== 'tab' || !to || to.kind !== 'tab') return; // from a tile or a closed card: it only moves
  const inRange = rangeIds(state.lastPick, to.tab.id);
  if (!inRange) return;
  const before = new Set(state.picked);
  state.picked = new Set([...state.shiftBase, ...inRange]);
  redraw(tickChanged(before), { keepKey: to.key });
}
// The tab ids from one tab's card to another's, as shown, a group tile between them with all of its tabs; null when
// either isn't shown.
function rangeIds(fromTabId, toTabId) {
  const cards = state.entries.filter((entry) => entry.kind === 'tab' || entry.kind === 'group');
  const at = (tabId) => cards.findIndex((entry) => entry.kind === 'tab' && entry.tab.id === tabId);
  const fromIndex = at(fromTabId), toIndex = at(toTabId);
  if (fromIndex < 0 || toIndex < 0) return null;
  return cards.slice(Math.min(fromIndex, toIndex), Math.max(fromIndex, toIndex) + 1).flatMap((entry) => (entry.kind === 'tab' ? [entry.tab.id] : entry.tabs.map((x) => x.id)));
}

// Quick actions act only on ticked tabs. While searching, "Select all N matching tabs" ticks the matches.
function targets() { return state.tabs.concat(state.workspaceOthers).filter((x) => state.picked.has(x.id)); } // (another window's: a workspace's view shows it)

// `err`: what the note says when Chrome refuses. Closing has Undo, so it doesn't ask "sure?" first.
const ACTIONS = [
  { id: 'close', icon: 'close', label: () => translate('actionClose'), title: () => translate('actionCloseTitle'), run: closeMany, error: () => translate('errorClose') },
  { id: 'copy', icon: 'link', label: () => translate('actionCopy'), title: () => translate('actionCopyTitle'), run: (tabs) => copyLinks(tabs, 'plain'), error: () => translate('copyFailed') },
  // In "More" (⋯): used less often, in groups (`more`: which one): where they go, then later or asleep, then what they are.
  // A `submenu` (tabs, anchor) => items shows beside its item; `when(tabs)`: offered only then.
  { id: 'workspace', more: 1, icon: 'windows', label: () => translate('workspaceAddTo'), when: (tabs) => tabs.some((x) => isMemberUrl(urlOf(x))), submenu: (tabs, anchor) => addToWorkspaceItems(adding(tabs.filter((x) => isMemberUrl(urlOf(x)))), anchor), error: () => translate('actionFailed') },
  { id: 'move', more: 1, icon: 'window', label: () => translate('tabMoveTo'), submenu: (tabs, anchor) => moveItems(tabs, anchor), error: () => translate('errorMove') },
  { id: 'markdown', more: 1, icon: 'markdown', label: () => translate('actionCopyMarkdown'), title: () => translate('actionCopyMarkdownTitle'), run: (tabs) => copyLinks(tabs, 'markdown'), error: () => translate('copyFailed') },
  { id: 'snooze', more: 2, icon: 'clock', label: () => translate('actionSnooze'), submenu: (tabs, anchor) => snoozeItems(tabs, anchor), error: () => translate('errorSnooze') },
  { id: 'archive', more: 2, icon: 'archive', label: () => translate('actionArchive'), run: archiveTabs, error: () => translate('errorArchive') },
  { id: 'sleep', more: 2, icon: 'moon', label: () => translate('actionSleep'), run: sleepTabs, error: () => translate('errorSleep') },
  { id: 'pin', more: 3, icon: 'pin', label: (tabs) => translate(tabs.length && tabs.every((x) => x.pinned) ? 'actionUnpin' : 'actionPin'), run: pinTabs, error: () => translate('errorPin') },
  { id: 'mute', more: 3, icon: 'muted', label: (tabs) => translate(tabs.length && tabs.every((x) => x.mutedInfo && x.mutedInfo.muted) ? 'actionUnmute' : 'actionMute'), run: muteTabs, error: () => translate('errorMute') },
  { id: 'bookmark', more: 3, icon: 'bookmark', label: () => translate('markMenu'), run: (tabs) => bookmarkDialog(tabs.filter((x) => isWorthReopening(urlOf(x))).map(pageOf)), error: () => translate('markError') },
];
// More's menu for the ticked tabs (`anchor`: its button): its actions, a line between their groups.
function moreActionItems(tabs, anchor) {
  const offered = ACTIONS.filter((action) => action.more && (!action.when || action.when(tabs)));
  return menuGroups(...[1, 2, 3].map((group) => offered.filter((action) => action.more === group).map((action) => ({
    icon: action.icon, label: action.label(tabs), error: action.error(),
    ...(action.submenu ? { submenu: () => action.submenu(targets(), anchor) } : { run: () => action.run(targets(), anchor) }),
  }))));
}

// The floating pill at the bottom: shows while searching (to tick every match), once tabs are ticked,
// and in the duplicates view (to confirm). It floats over the cards, so nothing below it moves.
function renderActions() {
  document.documentElement.classList.toggle('picking', state.picked.size > 0);
  if (state.duplicatesView) return renderDuplicatesBar();
  if (state.related) return renderRelatedBar();
  const tabs = targets();
  const count = tabs.length;
  const show = count > 0 || (!!state.query.trim() && state.found.length > 1);
  elements.actions.hidden = !show;
  elements.actions.classList.remove('duplicates');
  if (!show) return placeToast();
  const pool = pickPool();
  const allPicked = pool.length > 0 && pool.every((entry) => state.picked.has(entry.tab.id));
  elements.actionsCount.textContent = count ? translate('pickedCount', { count }) : '';
  elements.actionsCount.hidden = !count;
  elements.selectAll.hidden = allPicked || !pool.length;
  elements.selectAll.textContent = state.query.trim() ? translate('selectAllMatches', { count: pool.length }) : translate('selectAllTabs', { count: pool.length });
  elements.selectNone.hidden = count === 0;
  elements.actionsHint.hidden = count === 0; // a plain click switches: say how to tick more
  elements.actionsHint.textContent = translate('pickMoreHint', { key: IS_MAC ? '⌘' : 'Ctrl' });
  elements.actionsButtons.hidden = count === 0; // nothing to act on yet: only the "Select all" button shows
  const more = makeElement('button', 'quick-action more', null, 'actions-more');
  more.type = 'button';
  more.title = translate('actionMore');
  more.setAttribute('aria-label', translate('actionMore'));
  more.setAttribute('aria-haspopup', 'menu');
  more.append(svgOf(ICON.more));
  more.append(makeElement('span', '', translate('actionMore'), 'actions-more-label'));
  more.addEventListener('click', (event) => {
    event.stopPropagation();
    if (!pointerAllowed() || !count) return;
    menu(more, moreActionItems(tabs, more));
  });
  elements.actionsButtons.replaceChildren(...ACTIONS.filter((action) => !action.more).map((action) => {
    const button = makeElement('button', 'quick-action' + (action.id === 'close' ? ' danger' : ''), null, 'action-' + action.id);
    button.type = 'button';
    button.append(svgOf(ICON[action.icon]));
    button.append(makeElement('span', '', action.label(tabs), 'action-label'));
    if (action.title) button.title = action.title();
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      if (!pointerAllowed() || !count) return;
      Promise.resolve(action.run(targets(), button)).catch((error) => toast(action.error(), error));
    });
    return button;
  }), more);
  placeToast();
}

// Duplicates: first a view of just the copies (each card says whether it stays or closes), then confirm.
function renderDuplicatesBar() {
  const duplicateList = duplicates();
  elements.actions.hidden = false;
  elements.actions.classList.add('duplicates');
  elements.actionsCount.hidden = false;
  elements.actionsCount.textContent = duplicateList.length ? translate('duplicatesSummary', { count: duplicateList.length }) : translate('duplicatesNone');
  elements.selectAll.hidden = true;
  elements.selectNone.hidden = true;
  elements.actionsHint.hidden = true;
  elements.actionsButtons.hidden = false;
  const close = makeElement('button', 'quick-action danger', null, 'duplicates-close'); // no "sure?": Undo brings them back
  close.type = 'button';
  close.append(svgOf(ICON.close));
  close.append(makeElement('span', '', translate('duplicatesClose', { count: duplicateList.length }), 'duplicates-close-label'));
  close.disabled = !duplicateList.length;
  close.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) closeDuplicates(); });
  const back = makeElement('button', 'quick-action', null, 'duplicates-back');
  back.type = 'button';
  back.append(makeElement('span', '', translate('duplicatesBack'), 'duplicates-back-label'));
  back.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) duplicatesView(false); });
  elements.actionsButtons.replaceChildren(close, back);
  placeToast();
}
// ---- related tabs (a card's menu, the palette, Alt+L): the tab and those that belong with it, as a view of their own
// (Esc or "Back" leaves it). Related are: the tab it was opened from (Alt+B selects it), the tabs it opened and those
// opened from the same tab, another tab of the same pull request or work item (its files, its overview), and, from the
// text the pages show, the tabs whose pull request, work item or issue this one names ("#4567", "SHOP-12") or that name
// this one's (the background's MESSAGE.RELATED). Each card says why.
function localRelated(tab) {
  const why = new Map(), info = siteInfo(urlOf(tab));
  for (const other of state.tabs) {
    if (other.id === tab.id) continue;
    const otherInfo = info && info.id ? siteInfo(urlOf(other)) : null;
    if (other.id === tab.openerTabId) why.set(other.id, 'opener');
    else if (other.openerTabId === tab.id) why.set(other.id, 'opened');
    else if (Number.isInteger(tab.openerTabId) && other.openerTabId === tab.openerTabId) why.set(other.id, 'sibling');
    else if (otherInfo && otherInfo.service === info.service && otherInfo.scope === info.scope && otherInfo.kind === info.kind && otherInfo.id === info.id) why.set(other.id, 'same');
  }
  return why;
}
async function showRelated(entry) {
  if (!entry || entry.kind !== 'tab' || state.done) return;
  const tab = entry.tab;
  const why = localRelated(tab);
  const reply = await chrome.runtime.sendMessage({ type: MESSAGE.RELATED, tabId: tab.id }).catch(() => null);
  for (const { tabId, why: reason } of (reply && reply.related) || NONE) if (!why.has(tabId) && state.tabs.some((x) => x.id === tabId)) why.set(tabId, reason);
  if (state.done) return;
  if (!why.size) return toast(translate('relatedNone'));
  closePops();
  state.related = { tabId: tab.id, title: tabName(tab), why };
  state.duplicatesView = false;
  state.picked.clear();
  elements.search.value = state.query = '';
  state.searchSource = 'all';
  state.dropdown.hidden = true;
  refresh({ keepKey: entry.key });
  toTop();
  elements.live.textContent = translate('relatedTitle', { title: state.related.title }) + ' · ' + translate('relatedCount', { count: why.size });
}
function leaveRelated() {
  if (!state.related) return;
  const key = 't' + state.related.tabId;
  state.related = null;
  refresh({ keepKey: key });
}
// Why a card is in the related view, as its first tag.
function relatedTag(tab) {
  const why = state.related && state.related.why.get(tab.id);
  return why ? makeElement('span', 'tag related', translate('relatedWhy', { why }), 'card-related-why') : null;
}
function renderRelatedBar() {
  elements.actions.hidden = false;
  elements.actions.classList.add('duplicates');
  elements.actionsCount.hidden = false;
  elements.actionsCount.textContent = translate('relatedTitle', { title: state.related.title }) + ' · ' + translate('relatedCount', { count: state.related.why.size });
  elements.selectAll.hidden = elements.selectNone.hidden = elements.actionsHint.hidden = true;
  elements.actionsButtons.hidden = false;
  const tabs = state.tabs.filter((x) => x.id === state.related.tabId || state.related.why.has(x.id));
  const group = makeElement('button', 'quick-action', null, 'related-group');
  group.type = 'button';
  group.append(svgOf(ICON.plus), makeElement('span', '', translate('relatedGroup'), 'related-group-label'));
  group.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) groupTabs(tabs, state.related.title).catch((error) => toast(translate('actionFailed'), error)); });
  const back = makeElement('button', 'quick-action', null, 'related-back');
  back.type = 'button';
  back.append(makeElement('span', '', translate('duplicatesBack'), 'related-back-label'));
  back.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) leaveRelated(); });
  elements.actionsButtons.replaceChildren(group, back);
  placeToast();
}
// What a key about "the selected one" acts on: the highlighted result's tab while the search's results show, else the
// selected card.
function keyedEntry() {
  const row = dropdownShown() ? state.dropdown.items[state.dropdown.highlighted] : null;
  return row && row.kind === 'tab' ? row.entry : state.entries[state.selected];
}
// Alt+B: the card of the tab the selected one was opened from.
function selectOpener(entry = state.entries[state.selected]) {
  const opener = entry && entry.kind === 'tab' && state.tabs.find((x) => x.id === entry.tab.openerTabId);
  if (!opener) return toast(translate('openerNone'));
  if (state.related && !state.related.why.has(opener.id) && opener.id !== state.related.tabId) state.related = null;
  if (state.filter || state.starOnly || state.inGroup !== null && opener.groupId !== state.inGroup) { state.filter = null; state.starOnly = false; refresh(); }
  selectKey('t' + opener.id);
}

// ---- a site's tabs (a card's menu, the palette): those of the same site or project (utils/sites.js: an Azure DevOps
// project, a GitHub repository, a Jira project, else the host), to close at once (Undo brings them back) or to put in a
// tab group named after it.
const siteTabs = (tab) => { const key = siteScope(urlOf(tab)).key; return state.tabs.filter((x) => siteScope(urlOf(x)).key === key); };
// Into one tab group, in the window of the first: a new one named `name` (the next free colour), or, when the first is in
// a group already, that one. Undo takes out those it put in.
async function groupTabs(tabs, name) {
  const [first] = tabs;
  if (!first || !chrome.tabs.group) return;
  const moved = tabs.filter((x) => x.windowId === first.windowId && !(x.groupId >= 0 && x.groupId === first.groupId));
  if (!moved.length) return;
  const into = first.groupId >= 0 ? state.groups.get(first.groupId) : null;
  const id = into ? into.id : await putInGroup(moved.map((x) => x.id), { title: name.slice(0, 80), color: nextColor(first.windowId) }, first.windowId);
  if (into) await chrome.tabs.group({ tabIds: moved.map((x) => x.id), groupId: into.id });
  await reload();
  const title = (state.groups.get(id) || into || {}).title || name;
  toast(translate('siteGrouped', { count: moved.length, name: title }), null, { label: translate('undo'), run: async () => { await chrome.tabs.ungroup(moved.map((x) => x.id)).catch(() => {}); await reload(); } });
}
const groupSite = (tab) => groupTabs([tab, ...siteTabs(tab).filter((x) => x.id !== tab.id)], siteScope(urlOf(tab)).name);
// Not looked at for a week (not the one shown, pinned or playing): the palette closes or archives them.
const oldTabs = () => state.tabs.filter((x) => !x.active && !x.pinned && !x.audible && x.lastAccessed > 0 && Date.now() - x.lastAccessed >= 7 * DAY_MILLISECONDS);

// ---- workspaces (utils/workspaces.js): named sets of tabs that belong together (a project, a client...). A workspace
// keeps its tabs (its members) after they close; tabs opened from them, or while it is in use, join it until they close
// (Settings), and its rules take in more. One of them is in use at a time: the cards show only its tabs, then its closed
// ones (greyed, "Closed": choosing one opens it again, × takes it out). Their buttons sit by the "Open tabs" heading: All,
// then each with its icon, name and how many of its tabs are open (a closed one dimmed, with how many it keeps), the ⋯ of
// the one in use, then + (a new one). A press switches: to an open one, its tabs show here; a closed one's tabs open again,
// and Windowful tabs closes on them. Ctrl+press (or Shift) opens a closed one in a new window; a right-click (its ⋯,
// Shift+F10) has the rest; cards dropped on one go into it. Alt+A adds the selected tabs to one, Alt+Shift+1…9 (here and
// on any page) switches, Alt+Shift+` goes back to the one before. The background opens and closes their tabs
// (MESSAGE.WORKSPACE: utils/workspace-tabs.js).
const currentWorkspace = () => state.workspaces.find((workspace) => workspace.id === state.workspace) || null;
const workspaceById = (id) => state.workspaces.find((workspace) => workspace.id === id) || null;
// How one is named on screen: its icon, then its name.
const workspaceLabel = (workspace) => (workspace.icon ? workspace.icon + ' ' + workspace.name : workspace.name);
// A closed or snoozed page in it: one of its tabs, or one its addresses take in.
const pageInWorkspace = (workspace, url) => !!memberOf(workspace, url) || workspace.sites.some((rule) => ruleMatches(rule, url));
// A recently closed page shown with it: one in it (but one of its own tabs, which has its closed tab's card).
const closedInWorkspace = (workspace, item) => item.fields.some(([, url]) => pageInWorkspace(workspace, url)) && (item.kind === 'window' || !memberOf(workspace, item.url));
const shiftAltKey = (key) => (IS_MAC ? '⌥⇧' : 'Alt+Shift+') + key;
// Which open tab is in which workspace (utils/workspaces.js workspaceIndex): made once for everything drawn from the same
// tabs, workspaces, workspace tabs, groups and snoozed tabs (a keystroke, a selection make none). The other windows' tabs
// count too (only this window's show: Settings), so one open elsewhere is open, and its tabs there aren't closed ones. A
// snoozed one is no closed one: it shows (and opens) as a snoozed tab, at its time.
let membershipMade = null;
function workspaceMembership() {
  const made = [state.workspaces, state.workspaceTabs, state.groups, state.tabs, state.workspaceOthers, state.snoozed];
  if (!membershipMade || membershipMade.made.some((value, i) => value !== made[i])) {
    const snoozed = new Set(state.snoozed.map((x) => normalizeUrl(x.url)));
    membershipMade = { made, index: workspaceIndex(state.workspaces, state.workspaceTabs, state.groups, state.workspaceOthers.length ? [...state.tabs, ...state.workspaceOthers] : state.tabs, snoozed) };
  }
  return membershipMade.index;
}
const askWorkspaces = (message) => chrome.runtime.sendMessage({ type: MESSAGE.WORKSPACE, ...message }).catch(() => null);
// As read (getWorkspaces): the one in use (the one asked for last, until the background has it: workspaceInUse) and the
// one before it. One shown here that isn't in use (state.workspaceLook: looked into from its menu) stays shown until another
// one is in use; so does the one in use when it closes while the switcher shows it (its last tab closed, or Close: in use no
// more), not asked for here: its closed tabs stay on screen, and a note says it closed (renderWorkspaceNote).
let workspaceRead = null; // { current, open }: the one in use as read last, and whether the switcher was open then
function takeWorkspaces({ list, current, last }) {
  const before = workspaceRead, shown = state.workspace, known = (id) => list.some((x) => x.id === id);
  workspaceRead = { current, open: launched };
  state.workspaces = list;
  if (before && before.open && shown && shown === before.current && current === null && !state.workspaceLook && known(shown)) state.workspaceLook = { id: shown, current: null, closed: true, last: state.workspaceLast };
  const inUse = workspaceInUse({ list, current }), look = state.workspaceLook;
  if (look && (!known(look.id) || (inUse !== look.current && inUse !== null))) state.workspaceLook = null; // (another one in use now: it shows)
  else if (look) look.current = inUse; // (none in use now: the one in use before closed, this one stays shown)
  state.workspace = state.workspaceLook ? state.workspaceLook.id : inUse;
  if (state.workspace === current) state.workspaceLast = last || null; // (one asked for, not in use yet: the one before it is the one left here)
}
// The one kept shown as it closed, open again here (its tabs reopened: Ctrl+Z, or elsewhere): the background is asked to
// have it in use again, the one before it as before it closed (as Close's Undo does); its view stays until it has.
function endClosedLook() {
  const look = state.workspaceLook;
  if (!look || !look.closed || look.asked || !workspaceById(look.id)) return;
  if (!workspaceMembership().isOpen(look.id)) { look.seen = true; return; }
  if (!look.seen) return; // (not seen closed here yet: the tabs as read may be older than the workspaces)
  look.asked = true;
  askWorkspaces({ action: 'use', id: look.id, last: look.last });
}
// Read again now: the workspaces and which tab is whose (after the background changed them).
async function readWorkspaces() {
  const [workspaces, workspaceTabs] = await Promise.all([getWorkspaces(), getWorkspaceTabs()]);
  takeWorkspaces(workspaces);
  state.workspaceTabs = workspaceTabs;
}

// The closed tabs of the workspace in use as cards (derive): the same entry for the same one from one draw to the next,
// so a full draw keeps a card that shows the same (cardFor).
const memberEntryCache = new Map(); // key -> entry
function memberEntry(workspace, member) {
  const key = 'm' + workspace.id + '-' + member.id;
  let entry = memberEntryCache.get(key);
  if (!entry) {
    if (memberEntryCache.size > 2000) memberEntryCache.clear();
    entry = { kind: 'member', key, workspaceId: workspace.id };
    memberEntryCache.set(key, entry);
  }
  entry.member = member;
  entry.url = member.url;
  entry.item = { id: member.id, url: member.url, title: member.title, timestamp: member.used };
  entry.preview = state.memberPreviews[normalizeUrl(member.url)] || null;
  return entry;
}
// What the search compares one of their tabs by, worked out once per member and language (a member is the same object from
// one read of the workspaces to the next while it is stored the same: utils/workspaces.js): its address as stars, notes
// and names are kept by (urlKey), and its title, address and what it is on its site as fields (keptField).
const memberFields = new WeakMap(); // member -> { lang, key, title, url, site }
function memberFieldsOf(member, lang) {
  let fields = memberFields.get(member);
  if (!fields || fields.lang !== lang) {
    fields = { lang, key: urlKey(member.url), title: keptField(member.title), url: keptField(member.url), site: keptField(siteField(member.url)) };
    memberFields.set(member, fields);
  }
  return fields;
}
// Every workspace's closed tabs, for the search's results: [{ workspace, member, key, title, url, site, name, note, status }]
// (memberFieldsOf; its name, note and state as fields), worked out once for the same tabs, workspaces, language, names,
// notes and stars: each keystroke scores the same list (scoreBig), 40 x 300 of them at most, and looks nothing up.
let closedMembersMade = { made: [], list: [] };
function closedMemberList() {
  const made = [workspaceMembership(), getLocale(), state.titles, state.notes, state.stars];
  if (made.some((value, i) => value !== closedMembersMade.made[i])) {
    const [index, lang] = made;
    closedMembersMade = { made, list: state.workspaces.flatMap((workspace) => index.closedMembers(workspace.id).map((member) => {
      const { key, title, url, site } = memberFieldsOf(member, lang);
      return { workspace, member, key, title, url, site, name: keptField(customTitleAt(key)), note: keptField(noteAt(key)), status: pageStatusAt(key, 'closed') };
    })) };
  }
  return closedMembersMade.list;
}
// Those fields worked out ahead, a few at a time whenever the computer has a moment, once the cards are drawn: the first
// keystroke then finds them made (40 x 300 take a while, and a search goes through all of them).
function warmMemberFields() {
  const index = workspaceMembership(), lang = getLocale();
  const members = state.workspaces.flatMap((workspace) => index.closedMembers(workspace.id));
  let at = 0;
  const step = (deadline) => {
    const least = at + 50; // (a few each time, even when the moment came late, with none to spare)
    while (at < members.length && (at < least || !deadline || deadline.timeRemaining() > 1)) memberFieldsOf(members[at++], lang);
    if (at < members.length && !state.done) whenIdle(step);
  };
  if (members.length) whenIdle(step);
}
// When the computer has a moment (or after `timeout` milliseconds at the latest): what must not slow down what is being done now.
const whenIdle = (done, timeout = 1500) => (window.requestIdleCallback ? requestIdleCallback(done, { timeout }) : setTimeout(done, 0));
// Their pictures (the first ones'), read again only when they are other tabs than those read last; then drawn.
let memberPreviewsOf = null;
async function loadMemberPreviews() {
  const workspace = currentWorkspace();
  const urls = workspace ? workspaceMembership().closedMembers(workspace.id).slice(0, LIMITS.CLOSED_PREVIEW_LOOKUP).map((member) => member.url) : [];
  const wanted = [showsShots(), ...urls].join('\n'); // (read again once the cards show screenshots again: Settings -> Cards)
  if (wanted === memberPreviewsOf) return false;
  memberPreviewsOf = wanted;
  state.memberPreviews = urls.length ? await readCardPreviews(urls).catch(() => ({})) : {};
  return true;
}
const memberPreviewsLater = () => loadMemberPreviews().then((read) => { if (read && !state.done) redraw((entry) => entry.kind === 'member'); }, () => {});
// Del or its bin (its menu too): out of its workspace (Undo, Ctrl+Z put it back), the card beside it selected.
function removeMemberCard(entry) {
  const i = state.entries.indexOf(entry);
  const next = [state.entries[i + 1], state.entries[i - 1]].find((candidate) => candidate && candidate !== entry);
  return removeFromWorkspace(entry.workspaceId, [entry.member.id], { keepKey: next && next.key });
}
// Del or its bin right after Del or × closed tabs: the cards have moved up since, and it has only come under the key or the
// pointer (a run of Del, a double click). It stays in its workspace, and the note says how to take it out: once more, after
// a moment (then the run is over: the next ones go at once). True when it is held so.
const MEMBER_PAUSE_MILLISECONDS = 1500, MEMBER_AGAIN_MILLISECONDS = 600;
let deleteRun = { at: -Infinity, key: null }; // the last Del / × that closed tabs (key: null) or was held on a closed tab (its key)
function memberRemoveHeld(entry, way) {
  const now = performance.now();
  if (now - deleteRun.at >= (deleteRun.key === entry.key ? MEMBER_AGAIN_MILLISECONDS : MEMBER_PAUSE_MILLISECONDS)) {
    deleteRun = { at: -Infinity, key: null };
    return false;
  }
  deleteRun = { at: now, key: entry.key };
  const workspace = workspaceById(entry.workspaceId);
  toast(translate('memberRemoveAgain', { way, key: IS_MAC ? '⌘⌫' : 'Del', name: workspace ? workspaceLabel(workspace) : '' }));
  return true;
}

// A tab's workspaces, as a tag among its flags (Settings -> Workspaces): outside a workspace's own view, the first one it is
// in (its colour, icon and name), a dot for each other one; its tooltip names them all. One it is in only while it is open
// (it joined it, or its rules take it in) is outlined, and the tooltip says "until closed" by its name.
function workspaceTag(tab) {
  if (!state.workspaces.length || preference('showWorkspaceTags') === false) return null;
  const membership = workspaceMembership();
  const workspaces = membership.tabWorkspaces(tab).filter((id) => id !== state.workspace).map(workspaceById).filter(Boolean);
  if (!workspaces.length) return null;
  const kept = (workspace) => membership.how(tab, workspace.id) === 'member';
  const tag = makeElement('span', 'tag workspace-tag' + (kept(workspaces[0]) ? '' : ' joined'), null, 'card-workspace-tag');
  tag.dataset.groupColor = workspaces[0].color;
  tag.append(makeElement('span', 'workspace-tag-name', workspaceLabel(workspaces[0]), 'card-workspace-tag-name'));
  for (const other of workspaces.slice(1, 4)) { const dot = makeElement('span', 'workspace-tag-dot', null, 'card-workspace-tag-dot'); dot.dataset.groupColor = other.color; tag.append(dot); }
  tag.title = translate('workspaceTagTip', { names: listOf(workspaces.map((workspace) => (kept(workspace) ? workspaceLabel(workspace) : translate('workspaceTagJoined', { name: workspaceLabel(workspace) })))) });
  return tag;
}
// Names as a list in the language shown ("Shop, Docs and Wrike").
function listOf(names) {
  try { return new Intl.ListFormat(uiLang(), { type: 'conjunction' }).format(names); } catch { return names.join(', '); }
}
// In the view of the workspace in use, a tab that only joined it (opened from it: in it until it closes) says so.
function joinedTag(tab) {
  const workspace = currentWorkspace();
  if (!workspace || workspaceMembership().how(tab, workspace.id) !== 'joined') return null;
  const tag = makeElement('span', 'tag joined', translate('memberJoinedTag'), 'card-joined');
  tag.title = translate('memberJoinedTip', { name: workspaceLabel(workspace) });
  return tag;
}
// What of them a tab's card shows, as text (cardSignature).
function workspaceTagSignature(tab) {
  if (!state.workspaces.length) return '';
  const membership = workspaceMembership();
  return [state.workspace, preference('showWorkspaceTags'), membership.how(tab, state.workspace),
    ...membership.tabWorkspaces(tab).map((id) => { const workspace = workspaceById(id); return workspace ? workspace.color + ' ' + workspaceLabel(workspace) + ' ' + membership.how(tab, id) : ''; })].join('\u0002');
}

// How many of its tabs are open, as its button, its menu and Settings count them: none while it is closed (a tab its rules
// take in shows with it, but doesn't open it), unless it has no tabs of its own to open.
const openCount = (membership, id) => (membership.isOpen(id) || !membership.closedMembers(id).length ? membership.openTabs(id).length : 0);
// How many of its tabs are open (its button, Settings): "3 of 7 tabs open", "closed, 7 tabs", "no tabs yet" (its snoozed
// tabs are among them).
function workspaceSummary(membership, id) {
  const open = openCount(membership, id), kept = membership.closedMembers(id).length + membership.snoozedMembers(id).length;
  return translate('workspaceSummary', { state: open ? 'open' : kept ? 'closed' : 'empty', open, total: open + kept });
}
// Their buttons by the "Open tabs" heading: All (no workspace), then each one, in a row that scrolls sideways when they don't
// all fit (the wheel scrolls it too, its edges fade while there is more that way, and the one shown is scrolled into view),
// the ⋯ of the one shown beside it; then, with many of them (WORKSPACE_LIST_FROM) or while some are out of view, "All
// workspaces ▾" (all of them in a menu, where typing a name's first letters goes to it), and + (a new one). All, that and +
// stay in view. Beside the heading while they fit there, else on a row of their own under it (placeWorkspaces).
const WORKSPACE_LIST_FROM = 15;
let workspaceBar = null; // { all, strip, list, add }: made once, so the row keeps where it was scrolled to from one draw to the next
function workspaceBarParts() {
  if (workspaceBar) return workspaceBar;
  const all = makeElement('button', 'chip workspace-chip', null, 'workspace-all');
  all.type = 'button';
  all.append(makeElement('span', 'workspace-name', null, 'workspace-all-name'));
  all.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) switchWorkspace(null); });
  const strip = makeElement('div', 'workspace-strip', null, 'workspace-strip');
  strip.addEventListener('wheel', stripWheel, { passive: false });
  strip.addEventListener('scroll', () => fadeStrip(), { passive: true });
  const list = makeElement('button', 'chip workspace-chip workspace-list', null, 'workspace-list');
  list.type = 'button';
  list.setAttribute('aria-haspopup', 'menu');
  list.append(makeElement('span', 'workspace-name', null, 'workspace-list-label'), svgOf(ICON.chevron));
  list.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) workspaceListMenu(list); });
  const add = makeElement('button', 'chip workspace-chip workspace-new', null, 'workspace-new');
  add.type = 'button';
  add.setAttribute('aria-haspopup', 'menu');
  add.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) newWorkspaceMenu(add); });
  elements.workspaces.replaceChildren(all, strip, list, add);
  workspaceBar = { all, strip, list, add };
  return workspaceBar;
}
function renderWorkspaces() {
  const bar = elements.workspaces;
  bar.hidden = state.inGroup !== null || !!state.related || state.duplicatesView;
  renderOpenClosed();
  if (bar.hidden) return;
  bar.setAttribute('aria-label', translate('workspacesAria'));
  const { all, strip, list, add } = workspaceBarParts(), some = state.workspaces.length > 0;
  all.hidden = strip.hidden = !some;
  all.setAttribute('aria-pressed', String(!state.workspace));
  all.title = translate('workspaceAll') + ' (' + shiftAltKey(0) + ')';
  all.firstChild.textContent = translate('workspaceAllShort');
  const chips = [], membership = some ? workspaceMembership() : null;
  for (const workspace of state.workspaces) {
    chips.push(workspaceChip(workspace, membership));
    if (state.workspace === workspace.id) chips.push(workspaceMoreButton(workspace));
  }
  strip.replaceChildren(...chips);
  list.firstChild.textContent = translate('workspaceList');
  list.title = translate('workspaceListTip');
  add.title = translate('workspaceNew');
  add.setAttribute('aria-label', translate('workspaceNew'));
  add.replaceChildren(svgOf(ICON.plus), ...(some ? [] : [makeElement('span', 'workspace-name', translate('workspaceFirst'), 'workspace-new-label')]));
  placeWorkspaces();
}
// Beside the heading while they fit there (with Sort and the filters at the end of its line), else on a row of their own
// under it; "All workspaces ▾" while there are many, or while that row can't show them all. One read of the layout (their
// row's width with nothing scrolled away), then the classes; once that is drawn, the one shown is scrolled into view.
function placeWorkspaces() {
  const { all, strip, list, add } = workspaceBar, bar = elements.workspaces, head = bar.parentElement, count = state.workspaces.length;
  if (!count) {
    list.hidden = true;
    head.classList.remove('workspaces-below');
    return;
  }
  const gap = parseFloat(getComputedStyle(head).columnGap) || 0, inner = parseFloat(getComputedStyle(bar).columnGap) || 0;
  const wanted = all.offsetWidth + strip.scrollWidth + add.offsetWidth + 2 * inner; // (all of it, nothing scrolled away; without "All workspaces")
  const beside = head.clientWidth - head.querySelector('.open-title').offsetWidth - head.querySelector('.open-end').offsetWidth - 2 * gap;
  head.classList.toggle('workspaces-below', wanted > beside + 0.5);
  const hide = count < WORKSPACE_LIST_FROM && wanted <= head.clientWidth + 0.5; // (on a row of their own, still too many for it)
  if (list.hidden !== hide) list.hidden = hide;
  requestAnimationFrame(() => { if (!state.done) { showShownWorkspace(); fadeStrip(); } });
}
// The button of the one shown (and its ⋯) scrolled into view in the row, once each time another one is shown or the row's
// width changes: a row scrolled by hand meanwhile stays where it is.
let stripShown = null;
function showShownWorkspace() {
  const strip = workspaceBar.strip, shown = strip.querySelector('[aria-pressed="true"]');
  const mark = state.workspace + '|' + strip.clientWidth;
  if (!shown || strip.hidden || mark === stripShown) return;
  stripShown = mark;
  const more = shown.nextElementSibling && shown.nextElementSibling.matches('.workspace-more') ? shown.nextElementSibling : shown;
  const row = strip.getBoundingClientRect(), from = shown.getBoundingClientRect(), to = more.getBoundingClientRect(), fade = 28; // (clear of the faded edges)
  const left = Math.min(from.left, to.left), right = Math.max(from.right, to.right);
  const by = left < row.left + fade ? left - row.left - fade : right > row.right - fade ? right - row.right + fade : 0;
  if (by) strip.scrollLeft += by; // (the same both ways: right to left, scrollLeft runs from 0 down)
}
// Its edges fade while there is more to see that way.
function fadeStrip() {
  const strip = workspaceBar && workspaceBar.strip;
  if (!strip) return;
  const room = strip.scrollWidth - strip.clientWidth, along = Math.abs(strip.scrollLeft); // (from its start, either way)
  strip.classList.toggle('fade-start', room > 1 && along > 1);
  strip.classList.toggle('fade-end', room > 1 && along < room - 1);
}
// The wheel over the row scrolls it sideways (down: toward its end), until it is at that end: then the cards scroll. Not
// with Alt (the wheel steps through the cards then) or Ctrl (zoom), nor a sideways scroll (the row's own already).
function stripWheel(event) {
  const strip = event.currentTarget, room = strip.scrollWidth - strip.clientWidth, along = Math.abs(strip.scrollLeft);
  if (event.altKey || event.ctrlKey || room <= 1 || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
  if (event.deltaY > 0 ? along >= room - 1 : along <= 1) return;
  event.preventDefault();
  strip.scrollLeft += (event.deltaMode === 1 ? 40 : event.deltaMode === 2 ? strip.clientWidth : 1) * event.deltaY * (isRtl() ? -1 : 1);
}
// "All workspaces ▾": all tabs, then every workspace (the one shown ticked, its shortcut at its end), to switch to.
function workspaceListMenu(anchor) {
  menu(anchor, [
    { icon: 'windows', label: translate('workspaceAll'), on: !state.workspace, hint: 'Alt+Shift+0', run: () => switchWorkspace(null) },
    null,
    ...state.workspaces.map((workspace) => ({ dot: workspace.color, label: workspaceLabel(workspace), on: state.workspace === workspace.id, hint: workspace.key ? 'Alt+Shift+' + workspace.key : undefined, run: () => switchWorkspace(workspace.id) })),
  ], { back: anchor });
}
// One workspace's button: its colour, icon, name, and how many tabs (its open ones; a closed one, dimmed: those it keeps,
// snoozed ones too).
function workspaceChip(workspace, membership) {
  const id = workspace.id, open = openCount(membership, id), closed = membership.closedMembers(id).length + membership.snoozedMembers(id).length;
  const chip = makeElement('button', 'chip workspace-chip' + (open ? '' : ' dormant'), null, 'workspace-chip');
  chip.type = 'button';
  chip.dataset.workspace = id;
  chip.setAttribute('aria-pressed', String(state.workspace === id));
  const dot = makeElement('span', 'group-dot', null, 'workspace-dot');
  dot.dataset.groupColor = workspace.color;
  chip.append(dot);
  if (workspace.icon) chip.append(makeElement('span', 'workspace-icon', workspace.icon, 'workspace-chip-icon'));
  chip.append(makeElement('span', 'workspace-name', workspace.name, 'workspace-chip-name'));
  if (open || closed) chip.append(makeElement('span', 'count-badge', String(open || closed), 'workspace-count'));
  const summary = workspaceSummary(membership, id);
  chip.setAttribute('aria-label', translate('workspaceChipAria', { name: workspaceLabel(workspace), summary }));
  // (Ctrl+click opens its tabs in a new window only while they are all closed: an open one's are somewhere already, an empty
  // one has none to open)
  chip.title = [workspaceLabel(workspace), summary, workspace.key ? translate('workspaceChipKey', { key: shiftAltKey(workspace.key) }) : '',
    translate('workspaceChipHint', { state: !open && closed ? 'closed' : 'open', key: IS_MAC ? '⌘' : 'Ctrl' })].filter(Boolean).join('\n');
  chip.addEventListener('click', (event) => {
    event.stopPropagation();
    if (!pointerAllowed()) return;
    if (event.ctrlKey || event.metaKey || event.shiftKey) openWorkspaceWindow(id); else switchWorkspace(id);
  });
  chip.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (pointerAllowed()) workspaceMenu(workspace, chip, { at: { x: event.clientX, y: event.clientY } });
  });
  dropZone(chip, (what) => (droppedOn(id, what) || {}).count > 0, (what, event) => addToWorkspace(id, droppedOn(id, what, event)), 'drop-into');
  return chip;
}
// The ⋯ beside the button of the one in use: its menu (as a right-click on any of them).
function workspaceMoreButton(workspace) {
  const more = makeElement('button', 'chip workspace-more', null, 'workspace-more');
  more.type = 'button';
  const label = translate('workspaceMore', { name: workspaceLabel(workspace) });
  more.title = label;
  more.setAttribute('aria-label', label);
  more.setAttribute('aria-haspopup', 'menu');
  more.append(svgOf(ICON.more));
  more.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) workspaceMenu(workspace, more); });
  return more;
}
// "Open the 4 closed tabs" by the cards' tools, in the view of a workspace that has some.
function renderOpenClosed() {
  const workspace = state.inGroup === null && !state.related && !state.duplicatesView ? currentWorkspace() : null;
  const count = workspace ? workspaceMembership().closedMembers(workspace.id).length : 0;
  elements.openClosed.hidden = !count;
  if (!count) return;
  elements.openClosedText.textContent = translate('workspaceOpenClosed', { count });
  elements.openClosed.title = translate('paletteWorkspaceOpenClosed', { name: workspaceLabel(workspace) });
}
// A workspace with no tab at all yet, in use: how to give it some, with buttons for the tab Windowful tabs was opened over
// and for this window's tabs.
function renderWorkspaceEmpty(workspace) {
  const box = elements.workspaceEmpty;
  box.hidden = !workspace;
  if (!workspace) return box.replaceChildren();
  const here = state.tabs.find((x) => x.id === CONTEXT.sourceTab && isMemberUrl(urlOf(x)));
  const windowTabs = memberTabsOf(CONTEXT.sourceWindow);
  const buttons = makeElement('div', 'workspace-empty-buttons', null, 'workspace-empty-buttons');
  const action = (testid, label, tabs, icon) => {
    const control = makeElement('button', 'action', null, testid);
    control.type = 'button';
    control.append(icon, makeElement('span', '', label, testid + '-label'));
    control.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) addToWorkspace(workspace.id, adding(tabs)); });
    return control;
  };
  if (here) {
    const icon = makeElement('img', 'favicon', null, 'workspace-empty-favicon');
    icon.src = favicon(urlOf(here));
    icon.alt = '';
    const control = action('workspace-empty-add-tab', translate('workspaceAddThisTab'), [here], icon);
    control.title = tabName(here);
    buttons.append(control);
  }
  if (windowTabs.length > 1) buttons.append(action('workspace-empty-add-window', translate('workspaceAddWindowTabs', { count: windowTabs.length }), windowTabs, svgOf(ICON.window)));
  box.replaceChildren(makeElement('p', 'workspace-empty-title', translate('workspaceEmpty', { name: workspaceLabel(workspace) }), 'workspace-empty-title'),
    ...(buttons.firstChild ? [buttons] : []), makeElement('p', 'workspace-empty-how', translate('workspaceEmptyHow'), 'workspace-empty-how'));
}
// The tabs of a window that can be a workspace's (web pages and files).
const memberTabsOf = (windowId) => state.tabs.filter((x) => x.windowId === windowId && isMemberUrl(urlOf(x)));

// Switch to the workspace `id` (null: all tabs), from now on, also the next time Windowful tabs opens and on other pages
// (the background keeps the one in use, and does what leaving the one before does: Settings). One whose tabs show here:
// only they show. One none of whose tabs is here: the background shows its tab used last, wherever it is, or opens its
// tabs (in this window or a new one, Settings; `where` says which instead), and Windowful tabs closes on it; one with no
// tab at all shows how to give it some. A tab its rules take in only counts for one that has no tabs of its own to open.
async function switchWorkspace(id, { where } = {}) {
  const workspace = workspaceById(id);
  if (state.done || (id !== null && !workspace)) return;
  const membership = workspaceMembership();
  const shows = (tab) => (workspace.tabs.length ? ['member', 'joined'].includes(membership.how(tab, id)) : membership.has(tab, id));
  // (its tabs in the other windows show in its view too, only this window's showing otherwise: Settings)
  if (id !== null && !state.tabs.some((tab) => (state.scope === 'all' || tab.windowId === state.scope) && shows(tab)) && !state.workspaceOthers.some(shows)) {
    const answer = await askWorkspaces({ action: 'switch', id, sourceTabId: CONTEXT.sourceTab, windowId: CONTEXT.sourceWindow, ...(where ? { where } : {}) });
    if (state.done) return;
    if (answer && Number.isInteger(answer.tabId)) return finish('switch');
    return showWorkspace(id, false);
  }
  return showWorkspace(id);
}
// Only its tabs show here from now on (null: all of them). `tell`: the background has yet to hear of it.
function showWorkspace(id, tell = true) {
  if (tell) askWorkspaces(id === null ? { action: 'leave' } : { action: 'switch', id, focus: false });
  workspaceAsked = { id, at: Date.now() };
  state.workspaceLook = null;
  drawWorkspace(id);
}
// "Show its tabs (without opening them)" (a closed one's menu): its view, its closed tabs as cards, while the background
// hears nothing: none of its tabs opens, the one in use stays in use (and nothing of it is left: Settings). Choosing one of
// them opens just that one, and that workspace is the one in use then (openMembers).
function lookIntoWorkspace(id) {
  if (state.done || !workspaceById(id)) return;
  state.workspaceLook = { id, current: state.workspaceLook ? state.workspaceLook.current : state.workspace, closed: false };
  drawWorkspace(id);
}
// Its view (null: all tabs) drawn, its first card selected, and said.
function drawWorkspace(id) {
  if (state.workspace !== id) state.workspaceLast = state.workspace;
  state.workspace = id;
  refresh({ keepKey: '-' }); // (the first of its cards)
  toTop();
  memberPreviewsLater();
  elsewherePreviewsLater();
  const workspace = currentWorkspace();
  elements.live.textContent = workspace ? translate('workspaceEntered', { name: workspaceLabel(workspace), tabs: translate('tabs', { count: state.matchCount }) }) : translate('workspaceLeft');
}
// The one shown here while it isn't the one in use (state.workspaceLook), none of its tabs open: what that is ("Just
// looking…", or it closed while shown: screen readers hear that as it shows), and a button that switches to it, opening its tabs.
function renderWorkspaceNote(workspace) {
  const note = elements.workspaceNote, shown = !note.hidden;
  note.hidden = !workspace;
  if (!workspace) return note.replaceChildren();
  const text = translate(state.workspaceLook.closed ? 'workspaceKeptNote' : 'workspacePeekNote', { name: workspaceLabel(workspace) });
  if (!shown && state.workspaceLook.closed) elements.live.textContent = text;
  const open = makeElement('button', 'action', null, 'workspace-note-open');
  open.type = 'button';
  open.append(svgOf(ICON.history), makeElement('span', '', translate('workspaceOpenAll', { count: state.memberCount }), 'workspace-note-open-label'));
  open.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) switchWorkspace(workspace.id); });
  note.replaceChildren(makeElement('p', 'workspace-note-text', text, 'workspace-note-text'), open);
}
// Ctrl+press (or Shift) on its button, its menu: a closed one's tabs open in a new window (Windowful tabs closes on them);
// an open one's are somewhere already: as a press.
const openWorkspaceWindow = (id) => switchWorkspace(id, { where: 'new' });
// Alt+Shift+1…9 (0: all tabs).
function workspaceKey(key) {
  if (!key) return switchWorkspace(null);
  const workspace = state.workspaces.find((x) => x.key === key);
  if (workspace) switchWorkspace(workspace.id); else toast(translate('pageToastNoWorkspace', { key: String(key) }));
}
// Alt+Shift+` (and the palette): back to the one in use before this one (all tabs, when there was none).
function previousWorkspace() {
  const previous = workspaceById(state.workspaceLast);
  if (previous && previous.id !== state.workspace) return switchWorkspace(previous.id);
  if (state.workspace) return switchWorkspace(null);
  toast(translate('pageToastNoPreviousWorkspace'));
}
// Alt+Shift+] / Alt+Shift+[ (`direction` 1 / -1): the next workspace along their buttons, or the one before, round from the
// last to the first (from all tabs: the first / the last), as a press on its button does.
function stepWorkspace(direction) {
  const list = state.workspaces, at = list.findIndex((x) => x.id === state.workspace);
  const next = list.length ? list[at < 0 ? (direction > 0 ? 0 : list.length - 1) : (at + direction + list.length) % list.length] : null;
  if (!next || next.id === state.workspace) return toast(translate('workspaceStepNone'));
  switchWorkspace(next.id);
}
// The one in use, as read (getWorkspaces): the one asked for last (switchWorkspace) until the background has it in use,
// which can come after other changes are read.
let workspaceAsked = null; // { id, at }
function workspaceInUse({ list, current }) {
  const waiting = !!workspaceAsked && workspaceAsked.id !== current && Date.now() - workspaceAsked.at < 3000 && (workspaceAsked.id === null || list.some((x) => x.id === workspaceAsked.id));
  if (!waiting) workspaceAsked = null;
  return waiting ? workspaceAsked.id : current;
}
// They changed while the switcher is open (the background, Settings): read again and drawn, once for a burst of changes.
let workspacesTimer = 0;
function workspacesLater() {
  clearTimeout(workspacesTimer);
  workspacesTimer = setTimeout(async () => {
    try { await readWorkspaces(); } catch { return; }
    if (state.done) return;
    refresh();
    memberPreviewsLater();
    if (settingsOpen()) refreshWorkspaceEditors();
  }, 50);
}
// Change them (as utils/workspaces.js keeps them), then draw what they change.
async function changeWorkspaces(change) {
  const kept = await updateWorkspaces(change);
  takeWorkspaces(kept);
  if (!state.done) refresh();
  return kept;
}

// ---- what can be added to one: tabs (the background binds each to its workspace's tab) and pages that aren't open
const adding = (tabs = [], pages = []) => ({ tabs, pages, count: tabs.length + pages.length });
// A page's card that isn't an open tab, as one of a workspace's tabs.
const pageOfEntry = (entry) => ({ url: entry.item.url, title: entry.item.title || '' });
// What "add" takes (Alt+A, a workspace's menu, +): the ticked tabs, else the search's highlighted result while its results
// show (never the card hidden under them), else the selected card: its tab, a group's tabs, a page that isn't open. A
// workspace's view with no card at all: the tab Windowful tabs was opened over.
function addables() {
  const ticked = targets().filter((x) => isMemberUrl(urlOf(x)));
  if (ticked.length) return adding(ticked);
  if (dropdownShown()) return rowAddables(state.dropdown.items[state.dropdown.highlighted]);
  const entry = state.entries[state.selected];
  if (!entry) {
    const here = state.tabs.find((x) => x.id === CONTEXT.sourceTab);
    return here && !elements.workspaceEmpty.hidden && isMemberUrl(urlOf(here)) ? adding([here]) : adding();
  }
  if (entry.kind === 'tab') return adding(isMemberUrl(urlOf(entry.tab)) ? [entry.tab] : []);
  if (entry.kind === 'group') return adding(entry.tabs.filter((x) => isMemberUrl(urlOf(x))));
  return entry.item && entry.item.kind !== 'window' && isMemberUrl(entry.item.url) ? adding([], [pageOfEntry(entry)]) : adding();
}
// ...a result of the search: its tab, its group's tabs, or its page (a closed tab, one of a workspace's, an archived page, a
// bookmark, a page of the history); nothing for the others (a closed window, an address typed, a web search).
function rowAddables(row) {
  if (!row) return adding();
  if (row.kind === 'tab') return adding(isMemberUrl(urlOf(row.entry.tab)) ? [row.entry.tab] : []);
  if (row.kind === 'group') return adding(row.tabs.filter((x) => isMemberUrl(urlOf(x))));
  const page = { closed: row.closed && row.closed.kind !== 'window' && row.closed, member: row.member, archived: row.archived, mark: row.bookmark, visit: row.visit }[row.kind];
  return page && isMemberUrl(page.url) ? adding([], [{ url: page.url, title: page.title || '' }]) : adding();
}
// What a drop on a workspace's button adds to it (tabs, a group's, a page that isn't open, links from elsewhere), or null.
// While a link is still dragged its address can't be read: it is taken, and looked at once dropped.
function droppedOn(id, what, event = null) {
  if (what.ids) return adding(state.tabs.filter((x) => what.ids.includes(x.id) && isMemberUrl(urlOf(x))));
  if (what.group !== undefined) return adding(state.tabs.filter((x) => x.groupId === what.group && isMemberUrl(urlOf(x))));
  if (what.page) return what.page.item.kind !== 'window' && isMemberUrl(what.page.item.url) && !(what.page.kind === 'member' && what.page.workspaceId === id) ? adding([], [pageOfEntry(what.page)]) : null;
  if (what.link) return event ? adding([], droppedLinks(event).filter(isMemberUrl).map((url) => ({ url, title: '' }))) : adding([], [{ url: '' }]);
  return null;
}
// "Add to workspace ▸" (a card's menu, the ticked tabs' More; as a menu of its own: Alt+A, the palette): each workspace (its
// digit picks it there too), then a new one with them. For one tab (or one page), as the browser's own menu: each ticked when
// it is one of that workspace's tabs, a press adds it or takes it out.
function addToWorkspaceItems(added, anchor) {
  const one = added.count === 1 ? added.tabs[0] || added.pages[0] : null, membership = one ? workspaceMembership() : null;
  const memberIn = (workspace) => (!one ? null : added.tabs.length ? membership.memberOfTab(one, workspace.id) : memberOf(workspace, one.url));
  return [
    ...state.workspaces.map((workspace) => {
      const member = memberIn(workspace);
      return { dot: workspace.color, label: workspaceLabel(workspace), key: workspace.key ? String(workspace.key) : undefined, ...(one ? { checked: !!member } : {}),
        run: () => (member ? removeFromWorkspace(workspace.id, [member.id]) : addToWorkspace(workspace.id, added)) };
    }),
    ...(state.workspaces.length ? [null] : []),
    { icon: 'plus', label: translate('workspaceNewWith', { count: added.count }), run: () => newWorkspaceForm(added, anchor) },
  ];
}
function addToWorkspaceMenu(added, anchor) {
  if (!added.count) return toast(translate('pageToastCantAddPage'));
  menu(anchor, addToWorkspaceItems(added, anchor), { back: elements.search });
}
// Alt+A: the selected tab (or the ticked ones) into a workspace, from a menu at its card. Alt may still be held from Alt+Q:
// letting go of it now must not switch to the selected tab (the menu is to be used first).
function addSelectedToWorkspace() {
  stopHolding();
  const added = addables();
  if (!added.count) return toast(translate('workspaceNothingToAdd'));
  const card = dropdownShown() ? null : cardAt(state.selected);
  addToWorkspaceMenu(added, (card && card.querySelector('.head')) || card || elements.search);
}
// Into the workspace `id` they go (`added`: adding()), and it says so; Undo takes out those it didn't have.
async function addToWorkspace(id, added) {
  const workspace = workspaceById(id);
  if (!workspace || state.done) return;
  if (!added || !added.count) return toast(translate('pageToastCantAddPage'));
  const answer = await askWorkspaces({ action: 'add', id, tabIds: added.tabs.map((x) => x.id), pages: added.pages.map(({ url, title }) => ({ url, title })) });
  if (state.done) return;
  if (!answer || !answer.ok) return toast(translate('actionFailed'));
  state.picked.clear();
  await readWorkspaces();
  if (state.done) return;
  refresh();
  if (settingsOpen()) redrawWorkspaceEditor(id);
  const name = workspaceLabel(workspace);
  if (!answer.added && !answer.kept) return toast(workspace.tabs.length >= WORKSPACE_LIMITS.TABS ? translate('pageToastWorkspaceFull', { name }) : translate('pageToastCantAddPage'));
  const addedIds = answer.addedIds || [];
  toast(translate('workspaceAdded', { count: answer.added, name }), null, addedIds.length ? { label: translate('undo'), run: () => removeFromWorkspace(id, addedIds, { quiet: true }) } : undefined);
}
// Take these of its tabs out of the workspace `id` (their open tabs stay open), and say so; Undo (Ctrl+Z, one removal per
// press) puts them back where they were. `quiet`: an Undo itself (nothing said). `keepKey`: the card selected after.
async function removeFromWorkspace(id, memberIds, { keepKey = null, quiet = false } = {}) {
  const workspace = workspaceById(id);
  if (!workspace || state.done) return;
  const answer = await askWorkspaces({ action: 'remove', id, memberIds });
  if (state.done) return;
  if (!answer || !answer.ok || !answer.removed.length) return toast(translate('actionFailed'));
  await readWorkspaces();
  if (state.done) return;
  refresh(keepKey ? { keepKey } : {});
  if (settingsOpen()) redrawWorkspaceEditor(id);
  if (quiet) return;
  pushUndo(answer.removed, 'members', translate('memberRemoved', { count: answer.removed.length, name: workspaceLabel(workspace) }), answer.removed.length, { workspaceId: id });
}
// Its tabs taken out of the workspace `id` (removeFromWorkspace answered them: `pages`), back in it where they were, the
// first one's card selected when it is one.
async function putMembersBack(id, pages) {
  const workspace = workspaceById(id);
  const answer = await askWorkspaces({ action: 'add', id, pages });
  if (state.done) return;
  if (!answer || !answer.ok) return toast(translate('errorUndo'));
  await readWorkspaces();
  if (state.done) return;
  refresh();
  const back = state.entries.findIndex((entry) => entry.kind === 'member' && entry.workspaceId === id && entry.member.id === pages[0].id);
  if (back >= 0) select(back);
  if (settingsOpen()) redrawWorkspaceEditor(id);
  toast(translate('workspaceAdded', { count: answer.added, name: workspace ? workspaceLabel(workspace) : '' }));
}
// "Keep in Shop" (a tab that joined it, or that its rules take in: its menu): one of its tabs, kept after it closes.
async function keepInWorkspace(id, tabs) {
  const workspace = workspaceById(id);
  if (!workspace || state.done) return;
  const answer = await askWorkspaces({ action: 'keep', id, tabIds: tabs.map((x) => x.id) });
  if (state.done) return;
  if (!answer || !answer.ok || !(answer.added || answer.kept)) return toast(translate('pageToastCantAddPage'));
  await readWorkspaces();
  if (state.done) return;
  refresh();
  toast(translate('memberKept', { name: workspaceLabel(workspace) }));
}
// A tab's menu: "Add to workspace ▸" (Alt+A, while no tab is ticked: it adds the ticked ones); in the view of the one in use,
// "Keep in Shop" (a tab that only joined it, or that its rules take in) or "Remove from Shop" (one of its tabs: it stays
// open, in it no more).
function workspaceItemsOf(tab, anchor) {
  if (!isMemberUrl(urlOf(tab))) return NONE;
  const items = [{ icon: 'windows', label: translate('workspaceAddTo'), hint: state.picked.size ? undefined : 'Alt+A', submenu: () => addToWorkspaceItems(adding([tab]), anchor) }];
  const workspace = currentWorkspace(), membership = workspaceMembership();
  const how = workspace ? membership.how(tab, workspace.id) : null;
  if (how === 'joined' || how === 'rule') items.push({ icon: 'plus', label: translate('memberKeep', { name: workspaceLabel(workspace) }), run: () => keepInWorkspace(workspace.id, [tab]) });
  else if (how === 'member') {
    const member = membership.memberOfTab(tab, workspace.id);
    items.push({ icon: 'close', label: translate('memberRemove', { name: workspaceLabel(workspace) }), run: () => removeFromWorkspace(workspace.id, [member.id]) });
  }
  return items;
}
// A tab's "Move to ▸": at its end "Workspace ▸" for one of a workspace's own tabs (of the one shown, else of the only one it
// is one of; one of several is ticked off or on in "Add to workspace ▸" instead).
function workspaceMoveItems(tab) {
  if (!isMemberUrl(urlOf(tab)) || state.workspaces.length < 2) return NONE;
  const workspace = currentWorkspace(), membership = workspaceMembership();
  const owners = membership.tabWorkspaces(tab).filter((id) => membership.how(tab, id) === 'member');
  const from = workspace && owners.includes(workspace.id) ? workspace : owners.length === 1 ? workspaceById(owners[0]) : null;
  return from ? [null, { icon: 'windows', label: translate('moveToWorkspace'), submenu: () => moveMemberItems(from.id, membership.memberOfTab(tab, from.id), tab) }] : NONE;
}
// One of a workspace's tabs into another one ("Move to workspace ▸": each other one, its digit picks it): a closed one (its
// card's menu), or an open one (`tab`: its card's "Move to ▸").
function moveMemberItems(fromId, member, tab = null) {
  return state.workspaces.filter((x) => x.id !== fromId).map((workspace) => ({ dot: workspace.color, label: workspaceLabel(workspace), key: workspace.key ? String(workspace.key) : undefined, run: () => moveMember(fromId, member, workspace.id, tab) }));
}
// ...added to the workspace `toId` (an open tab bound to it there), taken out of `fromId` (an open one stays open), said
// with one Undo (Ctrl+Z too) that does both back: moveBackToWorkspace.
async function moveMember(fromId, member, toId, tab = null) {
  const from = workspaceById(fromId), to = workspaceById(toId);
  if (!from || !to || !member || state.done) return;
  const { url, title, pinned, used } = member;
  const added = await askWorkspaces({ action: 'add', id: toId, ...(tab ? { tabIds: [tab.id], pages: [] } : { pages: [{ url, title, pinned, used }] }) });
  if (state.done) return;
  if (!added || !added.ok || !(added.added || added.kept)) return toast(translate('pageToastWorkspaceFull', { name: workspaceLabel(to) }));
  const removed = await askWorkspaces({ action: 'remove', id: fromId, memberIds: [member.id] });
  await readWorkspaces();
  if (state.done) return;
  refresh();
  if (settingsOpen()) refreshWorkspaceEditors();
  pushUndo([member], 'workspace-move', translate('memberMoved', { name: workspaceLabel(to) }), 1, { fromId, toId, addedIds: added.addedIds || [], removed: (removed && removed.removed) || [] });
}
// ...back where it was (the Undo): out of the one it went to (unless it was there before), in the one it came from again.
async function moveBackToWorkspace({ fromId, toId, addedIds, removed }) {
  if (addedIds.length) await askWorkspaces({ action: 'remove', id: toId, memberIds: addedIds });
  if (removed.length) await askWorkspaces({ action: 'add', id: fromId, pages: removed });
  await readWorkspaces();
  if (state.done) return;
  refresh();
  const from = workspaceById(fromId);
  if (from) toast(translate('memberMoved', { name: workspaceLabel(from) }));
}

// ---- opening, closing, putting to sleep
// Closed tabs of the workspace `id` (null: all of them) open again, in its window (where its tabs are, else this one; `where:
// 'new'`, a new one), each its tab again. With `focus` the first is shown and Windowful tabs closes on it; without, they
// open behind it (asleep until visited, Settings), Undo closes them again (they stay in it). Shown here without being in use
// (lookIntoWorkspace), it is the one in use once they are open.
async function openMembers(id, memberIds = null, { focus = true, where } = {}) {
  if (state.done) return;
  const looked = !!state.workspaceLook && state.workspaceLook.id === id;
  const answer = await askWorkspaces({ action: 'open-members', id, ...(memberIds ? { memberIds } : {}), sourceTabId: CONTEXT.sourceTab, focus, ...(where ? { where } : {}), ...(looked ? { use: true } : {}) });
  if (state.done) return;
  if (!answer || !answer.ok || !answer.opened) return toast(translate('actionFailed'));
  if (focus) return finish('switch');
  await reload();
  const tabIds = answer.tabIds || [];
  toast(translate('openedCount', { count: answer.opened }), null, tabIds.length ? { label: translate('undo'), run: async () => { await chrome.tabs.remove(tabIds).catch(() => {}); await reload(); } } : undefined);
}
const openClosedMembers = (id) => openMembers(id, null, { focus: false });
// Its open tabs into a new window of their own (its menu; Undo puts them back).
async function workspaceToWindow(id) {
  const tabs = workspaceMembership().openTabs(id).slice().sort((first, second) => first.windowId - second.windowId || first.index - second.index);
  if (tabs.length) await moveToNewWindow(tabs);
}
// Its open tabs to sleep (not the one shown, nor one playing): they free their memory, and load again when shown.
async function sleepWorkspace(id) {
  const workspace = workspaceById(id);
  if (!workspace || state.done) return;
  const answer = await askWorkspaces({ action: 'sleep', id });
  if (state.done) return;
  if (!answer || !answer.ok) return toast(translate('errorSleep'));
  toast(translate('workspaceSlept', { count: answer.slept, name: workspaceLabel(workspace) }));
  await reload();
}
// Close it: its open tabs close and stay in it (those that only joined it, or that its rules took in, become its tabs
// first); Undo opens the same ones again, in the window they closed from, and the one in use (it is in use no more once
// closed) is in use again. Over one of its tabs (the overlay), Windowful tabs closes with them: closeWorkspaceHere.
async function closeWorkspace(id) {
  const workspace = workspaceById(id);
  if (!workspace || state.done) return;
  const host = CONTEXT.mode === 'overlay' && state.tabs.find((x) => x.id === CONTEXT.sourceTab);
  if (host && workspaceMembership().has(host, id)) return closeWorkspaceHere(workspace);
  const inUse = state.workspace === id, before = state.workspaceLast;
  const answer = await askWorkspaces({ action: 'close', id });
  if (state.done) return;
  if (!answer || !answer.ok) return toast(translate('errorClose'));
  await reload();
  if (settingsOpen()) redrawWorkspaceEditor(id);
  const kept = answer.memberIds || [];
  toast(translate('workspaceClosed', { name: workspaceLabel(workspace), count: kept.length }), null, kept.length ? { label: translate('undo'), run: async () => {
    const look = state.workspaceLook;
    if (inUse && look && look.id === id) look.asked = true; // (this Undo makes it the one in use again: endClosedLook asks nothing)
    await askWorkspaces({ action: 'open-members', id, memberIds: kept, sourceTabId: CONTEXT.sourceTab, focus: false, ...(Number.isInteger(answer.windowId) ? { windowId: answer.windowId } : {}), ...(inUse ? { use: true, last: before } : {}) });
    await reload();
    if (settingsOpen()) redrawWorkspaceEditor(id);
  } } : undefined);
}
// ...over one of its tabs: it can offer no Undo then, so it asks first (how many tabs close, that they stay in it); the
// page shown once they are closed says what was done, and how to open them again (background.js).
function closeWorkspaceHere(workspace) {
  const id = workspace.id, membership = workspaceMembership();
  const count = membership.openTabs(id).filter((tab) => !(tab.pinned && membership.how(tab, id) === 'rule')).length; // (a pinned one only its rules take in stays open)
  confirmDialog({
    title: translate('workspaceCloseTitle', { name: workspaceLabel(workspace) }), text: translate('workspaceCloseText', { count, name: workspaceLabel(workspace) }), testid: 'workspace-close-confirm',
    actions: [{ label: translate('workspaceCloseConfirm', { count }), className: 'danger', testid: 'workspace-close-confirm-ok', run: () => {
      askWorkspaces({ action: 'close', id, notify: true, windowId: CONTEXT.sourceWindow });
      return finish('switch');
    } }],
  });
}

// ---- the menus: a workspace's own (its button), and + (a new one)
// A right-click on its button, its ⋯, Shift+F10 on it: everything that can be done with it. First the ways to it (with its
// Alt+Shift+digit), then what it does to its tabs, then the workspace itself (edit, duplicate, its place in the row), then
// delete.
function workspaceMenu(workspace, anchor, options = {}) {
  menu(anchor, workspaceMenuItems(workspace, anchor), { back: anchor, ...options });
}
function workspaceMenuItems(workspace, anchor) {
  const id = workspace.id, membership = workspaceMembership();
  const open = openCount(membership, id) > 0, closed = membership.closedMembers(id).length, selected = addables();
  const key = workspace.key ? 'Alt+Shift+' + workspace.key : undefined, looked = !!state.workspaceLook && state.workspaceLook.id === id;
  // Along the row of buttons, as it goes on screen (right to left: the next one is on the left).
  const at = state.workspaces.findIndex((x) => x.id === id), leftward = isRtl() ? 1 : -1;
  return menuGroups([
    (state.workspace !== id || looked) && (open || !closed ? { icon: 'goto', label: translate('workspaceUse'), hint: key, run: () => switchWorkspace(id) } : { icon: 'history', label: translate('workspaceOpenAll', { count: closed }), hint: key, run: () => switchWorkspace(id) }),
    !open && closed && { icon: 'window', label: translate('workspaceOpenWindow'), run: () => openWorkspaceWindow(id) },
    !open && closed && state.workspace !== id && { icon: 'cards', label: translate('workspacePeek'), run: () => lookIntoWorkspace(id) },
    open && closed && { icon: 'history', label: translate('workspaceOpenClosed', { count: closed }), run: () => openClosedMembers(id) },
  ], [
    selected.count && { icon: 'plus', label: translate('workspaceAddSelected', { count: selected.count }), run: () => addToWorkspace(id, selected) },
    (open || closed || membership.snoozedMembers(id).length) && { icon: 'link', label: translate('workspaceCopyLinks'), error: translate('copyFailed'), run: () => copyLinks([...membership.openTabs(id), ...membership.closedMembers(id), ...membership.snoozedMembers(id)], 'plain') },
    open && { icon: 'window', label: translate('workspaceToWindow'), error: translate('errorMove'), run: () => workspaceToWindow(id) },
    open && { icon: 'moon', label: translate('workspaceSleep'), run: () => sleepWorkspace(id) },
    open && { icon: 'close', label: translate('workspaceClose'), run: () => closeWorkspace(id) },
  ], [
    { icon: 'brush', label: translate('workspaceEdit'), run: () => editWorkspace(id, anchor) },
    { icon: 'duplicate', label: translate('workspaceDuplicate'), run: () => duplicateWorkspace(id) },
    !!state.workspaces[at + leftward] && { icon: 'arrowLeft', label: translate('workspaceMove', { way: 'left' }), run: () => moveWorkspace(id, leftward) },
    !!state.workspaces[at - leftward] && { icon: 'arrowRight', label: translate('workspaceMove', { way: 'right' }), run: () => moveWorkspace(id, -leftward) },
  ], [
    { icon: 'trash', label: translate('workspaceDelete'), danger: true, run: () => askDeleteWorkspace(id, anchor) },
  ]);
}
// A menu's items from groups of them (false: not offered), a separator between the groups that have any.
const menuGroups = (...groups) => groups.map((group) => group.filter(Boolean)).filter((group) => group.length).flatMap((group, i) => (i ? [null, ...group] : group));
// +: a new workspace, of the selected (or ticked) tabs, of this window's tabs, of the tab group shown, or empty; then its
// name, icon and colour (a small card), and it is made, the one in use. In Settings (`direct`) it is made at once, its card
// open there to name it (the one in use stays as it is: it is only being set up).
function newWorkspaceMenu(anchor, { direct = false } = {}) {
  menu(anchor, newWorkspaceItems(anchor, direct), { back: anchor });
}
function newWorkspaceItems(anchor, direct = false) {
  const make = (added, preset = {}) => (direct ? createWorkspace({ ...workspaceDraft(added, preset), color: preset.color || '' }, added, { name: true, use: false }) : newWorkspaceForm(added, anchor, preset));
  // A group's tile selected (nothing ticked; while the search's results show, a group's result), or a group's view: of that
  // group, as a group.
  const row = dropdownShown() ? state.dropdown.items[state.dropdown.highlighted] : null;
  const entry = row ? (row.kind === 'group' ? row : null) : state.entries[state.selected], tile = !targets().length && entry && entry.kind === 'group' ? entry.group : null;
  const selected = tile ? adding() : addables(), windowTabs = memberTabsOf(CONTEXT.sourceWindow);
  const group = tile || (state.inGroup !== null ? state.groups.get(state.inGroup) : null);
  const groupTabs = group ? state.tabs.filter((x) => x.groupId === group.id && isMemberUrl(urlOf(x))) : NONE;
  return [
    ...(selected.count ? [{ icon: 'tab', label: translate('workspaceNewSelected', { count: selected.count }), run: () => make(selected) }] : []),
    ...(windowTabs.length ? [{ icon: 'window', label: translate('workspaceNewWindow', { count: windowTabs.length }), run: () => make(adding(windowTabs), { name: state.windowNames[CONTEXT.sourceWindow] || '' }) }] : []),
    ...(groupTabs.length ? [{ icon: 'tab', label: translate('workspaceNewGroup', { name: groupName(group) }), run: () => make(adding(groupTabs), { name: group.title || '', color: groupColor(group) }) }] : []),
    { icon: 'plus', label: translate('workspaceNewEmpty'), run: () => make(adding()) },
  ];
}
// What a new one starts with: the name given (else the site or project of its first tab), no icon, the colour given (else
// the first one no workspace has).
function workspaceDraft(added, { name = '', color = '' } = {}) {
  const first = added.tabs.length ? urlOf(added.tabs[0]) : added.pages.length ? added.pages[0].url : '';
  return { name: name || (first ? siteScope(first).name : ''), icon: '', color: GROUP_COLORS.includes(color) ? color : freeColor(state.workspaces) };
}
// The first colour none of `list` has (not grey), else blue.
function freeColor(list) {
  const used = new Set(list.map((x) => x.color));
  return GROUP_COLORS.find((x) => x !== 'grey' && !used.has(x)) || 'blue';
}
// Its name, icon and colour in a small card, then it is made (createWorkspace).
function newWorkspaceForm(added, anchor, preset = {}) {
  workspaceForm(anchor, workspaceDraft(added, preset), (values) => createWorkspace(values, added));
}
// A small card for a workspace's name, icon (an emoji: a few to pick from) and colour, below `anchor`, like the tab group
// editor. Create (Enter) makes it; Cancel, Esc or a press outside leaves it.
const WORKSPACE_EMOJIS = ['💼', '🛒', '📚', '🧪', '🏠', '🎮', '✈️', '🎨'];
function workspaceForm(anchor, { name, icon, color }, save) {
  closePops();
  const back = document.activeElement && document.activeElement !== document.body ? document.activeElement : elements.search;
  const popover = makeElement('form', 'popover workspace-popover', null, 'workspace-form');
  popover.setAttribute('role', 'dialog');
  popover.setAttribute('aria-modal', 'true');
  popover.setAttribute('aria-labelledby', 'workspace-form-heading');
  const heading = makeElement('h4', 'workspace-form-heading', translate('workspaceNew'), 'workspace-form-title');
  heading.id = 'workspace-form-heading';
  const field = (label, control, testid) => { const box = makeElement('label', 'workspace-field', null, testid); box.append(makeElement('span', 'workspace-label', label, testid + '-text'), control); return box; };
  const nameInput = makeElement('input', 'workspace-input', null, 'workspace-form-name');
  nameInput.value = name;
  nameInput.placeholder = translate('workspaceNamePlaceholder');
  nameInput.maxLength = WORKSPACE_LIMITS.NAME;
  nameInput.autocomplete = 'off';
  const iconInput = makeElement('input', 'workspace-input workspace-icon-input', null, 'workspace-form-icon');
  iconInput.value = icon;
  iconInput.maxLength = WORKSPACE_LIMITS.ICON;
  iconInput.autocomplete = 'off';
  iconInput.spellcheck = false;
  const emojis = makeElement('div', 'workspace-emojis', null, 'workspace-form-emojis');
  for (const emoji of WORKSPACE_EMOJIS) {
    const pick = makeElement('button', 'workspace-emoji', emoji, 'workspace-form-emoji');
    pick.type = 'button';
    pick.setAttribute('aria-pressed', String(icon === emoji));
    pick.addEventListener('click', (event) => {
      event.stopPropagation();
      iconInput.value = iconInput.value === emoji ? '' : emoji; // (again: none)
      emojis.querySelectorAll('.workspace-emoji').forEach((x) => x.setAttribute('aria-pressed', String(x.textContent === iconInput.value)));
    });
    emojis.append(pick);
  }
  iconInput.addEventListener('input', () => emojis.querySelectorAll('.workspace-emoji').forEach((x) => x.setAttribute('aria-pressed', String(x.textContent === iconInput.value.trim()))));
  let chosen = color;
  const colors = makeElement('div', 'group-colors', null, 'workspace-form-colors');
  colors.setAttribute('role', 'radiogroup');
  colors.setAttribute('aria-label', translate('groupColorLabel'));
  const paint = () => colors.querySelectorAll('.group-swatch').forEach((swatch) => swatch.setAttribute('aria-checked', String(swatch.dataset.groupColor === chosen)));
  for (const swatchColor of GROUP_COLORS) {
    const swatch = makeElement('button', 'group-swatch', null, 'workspace-form-color');
    swatch.type = 'button';
    swatch.dataset.groupColor = swatchColor;
    swatch.setAttribute('role', 'radio');
    swatch.setAttribute('aria-label', translate('groupColorName', { color: swatchColor }));
    swatch.title = translate('groupColorName', { color: swatchColor });
    swatch.addEventListener('click', (event) => { event.stopPropagation(); chosen = swatchColor; paint(); });
    colors.append(swatch);
  }
  paint();
  const row = makeElement('div', 'row', null, 'workspace-form-buttons');
  const cancel = makeElement('button', 'button quiet', translate('cancel'), 'workspace-form-cancel');
  cancel.type = 'button';
  const create = makeElement('button', 'button primary', translate('workspaceCreate'), 'workspace-form-save');
  create.type = 'submit';
  row.append(makeElement('span', 'grow', null, 'workspace-form-spacer'), cancel, create);
  popover.append(heading, field(translate('workspaceName'), nameInput, 'workspace-form-name-field'), field(translate('workspaceIcon'), iconInput, 'workspace-form-icon-field'), emojis,
    colors, makeElement('p', 'popover-fine-print', translate('workspaceFormNote'), 'workspace-form-note'), row);
  const outside = (event) => { if (!popover.contains(event.target)) popover.close(); };
  popover.close = (refocus = true) => {
    if (!popover.isConnected) return;
    popover.remove();
    document.removeEventListener('mousedown', outside, true);
    if (refocus) (back.isConnected && back.tabIndex >= 0 ? back : elements.search).focus({ preventScroll: true });
  };
  popover.addEventListener('click', (event) => event.stopPropagation());
  popover.addEventListener('keydown', (event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); popover.close(); } });
  cancel.addEventListener('click', (event) => { event.stopPropagation(); popover.close(); });
  popover.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!pointerAllowed()) return;
    popover.close(false); // (the focus goes to what is made: createWorkspace; failing that, to the search box)
    Promise.resolve(save({ name: nameInput.value.trim(), icon: iconInput.value.trim(), color: chosen })).catch((error) => {
      toast(translate('actionFailed'), error);
      if (!state.done && !elements.app.contains(document.activeElement)) elements.search.focus({ preventScroll: true });
    });
  });
  elements.app.append(popover);
  dropFrom(popover, (anchor && anchor.isConnected ? anchor : elements.search).getBoundingClientRect(), { fit: true });
  setTimeout(() => { if (popover.isConnected) document.addEventListener('mousedown', outside, true); }, 0);
  nameInput.focus({ preventScroll: true });
  nameInput.select();
}
// Make it, with these tabs (`added`: adding()), and (`use`) it is the one in use (its tabs show; nothing opens or closes),
// its button focused. Undo takes it away again. In Settings its card opens; `name`: its name there, selected, to type
// another. Its shortcut (and its name and colour, when none is given) from the workspaces as they are when it is stored:
// one may have been made elsewhere meanwhile (a page's right-click menu).
async function createWorkspace({ name, icon, color }, added = adding(), { name: focusName = false, use = true } = {}) {
  const tabs = added.tabs.filter((x) => isMemberUrl(urlOf(x)));
  const id = workspaceId();
  const kept = await changeWorkspaces(({ list, current }) => ({ list: [...list, {
    id, name: name || translate('workspaceDefaultName', { number: list.length + 1 }), icon, color: GROUP_COLORS.includes(color) ? color : freeColor(list), key: freeKey(list),
    tabs: [...tabs.map((x) => ({ url: urlOf(x), title: x.title || '', pinned: !!x.pinned, used: x.lastAccessed || 0 })), ...added.pages], sites: [], groups: [], pinned: false,
  }], current }));
  const made = kept.list.find((x) => x.id === id);
  if (!made) {
    toast(translate('workspaceTooMany', { count: WORKSPACE_LIMITS.COUNT }));
    if (!settingsOpen()) elements.search.focus({ preventScroll: true }); // (its small card has closed)
    return;
  }
  if (tabs.length) await askWorkspaces({ action: 'add', id: made.id, tabIds: tabs.map((x) => x.id) }); // (the background binds its tabs to them)
  if (state.done) return;
  state.picked.clear();
  if (use) showWorkspace(made.id); else refresh();
  if (settingsOpen()) {
    openEditors.set(made.id, true);
    await openSettings(settingsAnchor || elements.menuButton, true);
    const input = focusName && document.querySelector('.settings-back [data-workspace="' + made.id + '"] [data-testid="workspace-name-input"]');
    if (input) { input.focus({ preventScroll: true }); input.select(); input.scrollIntoView({ block: 'nearest' }); }
  } else (elements.workspaces.querySelector('[data-workspace="' + made.id + '"]') || elements.search).focus({ preventScroll: true });
  toast(translate('workspaceMade', { name: workspaceLabel(made) }), null, { label: translate('undo'), run: () => dropWorkspace(made.id) });
}
// Settings' Edit…, a workspace's menu: Settings -> Workspaces, its editor open, its name selected, to type another.
async function editWorkspace(id, anchor = elements.menuButton) {
  openEditors.set(id, true);
  await updateView({ settingsTab: 'workspaces' }).catch(() => {});
  await openSettings(anchor, settingsOpen());
  const name = document.querySelector('.settings-back [data-workspace="' + id + '"] [data-testid="workspace-name-input"]');
  if (name) { name.focus({ preventScroll: true }); name.select(); name.scrollIntoView({ block: 'nearest' }); }
}
// A page's right-click menu has just made it, named after the page's site (launch show 'workspace:<id>'): its card in
// Settings, and a note on how to name it.
async function nameNewWorkspace(id) {
  if (!workspaceById(id)) await readWorkspaces(); // (made just before this opened: one prepared earlier read them before)
  const workspace = workspaceById(id);
  if (!workspace || state.done) return; // (deleted meanwhile)
  await editWorkspace(id);
  toast(translate('workspaceMadeFromPage', { name: workspaceLabel(workspace) }));
}
// "Save this window as a workspace" (the palette, the toolbar button's menu): its name (the window's, when it has one), icon
// and colour in a small card, then it is made, the one in use.
function saveWindowAsWorkspace() {
  const tabs = memberTabsOf(CONTEXT.sourceWindow);
  if (!tabs.length) return toast(translate('workspaceWindowNothing'));
  newWorkspaceForm(adding(tabs), elements.search, { name: state.windowNames[CONTEXT.sourceWindow] || '' });
}
// A copy of it, after it (its tabs and rules, as stored now; not its shortcut, which stays the first one's). Undo takes it
// away. In Settings its card opens, its heading focused.
async function duplicateWorkspace(id) {
  if (!workspaceById(id)) return;
  const copyId = workspaceId();
  const kept = await changeWorkspaces(({ list, current }) => {
    const at = list.findIndex((x) => x.id === id);
    if (at < 0) return null;
    const copy = { ...list[at], id: copyId, name: translate('workspaceCopyName', { name: list[at].name }), key: 0 };
    return { list: [...list.slice(0, at + 1), copy, ...list.slice(at + 1)], current };
  });
  const made = kept.list.find((x) => x.id === copyId);
  if (!made) return toast(kept.list.some((x) => x.id === id) ? translate('workspaceTooMany', { count: WORKSPACE_LIMITS.COUNT }) : translate('actionFailed')); // (or it was deleted meanwhile)
  if (settingsOpen()) {
    openEditors.set(made.id, true);
    await openSettings(settingsAnchor || elements.menuButton, true);
    focusWorkspaceEditor(made.id);
  }
  toast(translate('workspaceMade', { name: workspaceLabel(made) }), null, { label: translate('undo'), run: () => dropWorkspace(made.id) });
}
// Settings -> Workspaces: the focus on the heading of the card of the workspace `id` (after its card was drawn anew).
function focusWorkspaceEditor(id) {
  const summary = document.querySelector('.settings-back [data-workspace="' + id + '"] [data-testid="workspace-summary"]');
  if (summary) { summary.focus({ preventScroll: true }); summary.scrollIntoView({ block: 'nearest' }); }
}
// One place along their row (its menu: left / right; Settings: up / down).
async function moveWorkspace(id, step) {
  await changeWorkspaces(({ list, current }) => {
    const at = list.findIndex((x) => x.id === id), to = at + step;
    if (at < 0 || to < 0 || to >= list.length) return null;
    const moved = [...list];
    [moved[at], moved[to]] = [moved[to], moved[at]];
    return { list: moved, current };
  });
}
// Gone, saying nothing (the Undo of making one): the one in use before it is again, if it was in use. In Settings the focus
// goes to the first card's heading (or to New workspace).
async function dropWorkspace(id) {
  const wasInUse = state.workspace === id;
  await changeWorkspaces(({ list, current }) => ({ list: list.filter((x) => x.id !== id), current: current === id ? null : current }));
  if (state.done) return;
  if (wasInUse) showWorkspace(workspaceById(state.workspaceLast) ? state.workspaceLast : null);
  if (settingsOpen()) {
    await openSettings(settingsAnchor || elements.menuButton, true);
    focusFirstWorkspaceEditor();
  }
}
const focusFirstWorkspaceEditor = () => { const next = document.querySelector('.settings-back [data-testid="workspace-summary"]') || document.querySelector('.settings-back [data-testid="settings-workspace-new"]'); if (next) next.focus({ preventScroll: true }); };
// Delete (its menu, Settings): one with tabs always asks first, in place: a small menu at what was pressed, "Delete Shop and
// its 12 tabs?", Delete or Cancel (the focus back on what was pressed).
function askDeleteWorkspace(id, anchor) {
  const workspace = workspaceById(id);
  if (!workspace || state.done) return;
  if (!workspace.tabs.length) return deleteWorkspace(id);
  const at = deleteAnchor(id, anchor);
  menu(at, [
    { prompt: translate('workspaceDeleteAsk', { name: workspaceLabel(workspace), count: workspace.tabs.length }), note: translate('workspaceDeleteNote', { key: IS_MAC ? '⌘Z' : 'Ctrl+Z' }) },
    { icon: 'trash', label: translate('workspaceDelete'), danger: true, run: () => deleteWorkspace(id) },
    { icon: 'close', label: translate('cancel'), run: () => {} },
  ], { back: at });
}
// What was pressed; drawn anew meanwhile (a preview came, the background bound a tab), the same thing as it is now: its
// Delete in Settings, its ⋯, its button; else the search box.
function deleteAnchor(id, anchor) {
  if (anchor && anchor.isConnected) return anchor;
  const testid = anchor ? anchor.dataset.testid : '';
  const again = testid === 'workspace-delete' ? document.querySelector('.settings-back [data-workspace="' + id + '"] [data-testid="workspace-delete"]')
    : elements.workspaces.hidden ? null
    : (testid === 'workspace-more' && state.workspace === id && elements.workspaces.querySelector('[data-testid="workspace-more"]')) || elements.workspaces.querySelector('[data-testid="workspace-chip"][data-workspace="' + id + '"]');
  return again || elements.search;
}
// Delete it (its tabs stay open, in no workspace); Undo (Ctrl+Z too) brings it back (as it was stored when deleted, its tabs
// with it: nothing changes it while it is gone), where it was, in use if it was: restoreWorkspace.
async function deleteWorkspace(id) {
  const shown = workspaceById(id);
  if (!shown) return;
  let before = shown, at = state.workspaces.indexOf(shown), wasCurrent = state.workspace === id;
  await changeWorkspaces(({ list, current }) => {
    const i = list.findIndex((x) => x.id === id);
    if (i >= 0) [before, at, wasCurrent] = [list[i], i, current === id];
    return { list: list.filter((x) => x.id !== id), current: current === id ? null : current };
  });
  if (settingsOpen()) {
    await openSettings(settingsAnchor || elements.menuButton, true);
    focusFirstWorkspaceEditor();
  }
  pushUndo(before.tabs, 'workspace', translate('workspaceDeleted', { name: workspaceLabel(before) }), before.tabs.length, { workspace: before, index: at, wasCurrent });
}
// ...back (the Undo): where it was, in use if it was; in Settings its card's heading focused. Not when as many as there can
// be were made meanwhile (it says so, and nothing changes); its shortcut only while no other one has taken it.
async function restoreWorkspace({ workspace, index, wasCurrent }) {
  const kept = await changeWorkspaces(({ list, current }) => {
    if (list.some((x) => x.id === workspace.id) || list.length >= WORKSPACE_LIMITS.COUNT) return null;
    const back = list.some((x) => x.key === workspace.key) ? { ...workspace, key: 0 } : workspace;
    return { list: [...list.slice(0, index), back, ...list.slice(index)], current: wasCurrent ? workspace.id : current };
  });
  if (state.done) return;
  if (!kept.list.some((x) => x.id === workspace.id)) return toast(translate('workspaceTooMany', { count: WORKSPACE_LIMITS.COUNT }));
  toast(translate('workspaceRestored', { name: workspaceLabel(workspace) }));
  if (!settingsOpen()) return;
  await openSettings(settingsAnchor || elements.menuButton, true);
  focusWorkspaceEditor(workspace.id);
}

// The palette: each workspace, All tabs, back to the one before, a new one (of this tab, of this window), this tab into
// one, and, for the one in use, close it and open its closed tabs.
function workspaceActions() {
  const current = currentWorkspace(), previous = workspaceById(state.workspaceLast);
  const closedCount = () => (current ? workspaceMembership().closedMembers(current.id).length : 0);
  return [
    ...state.workspaces.map((workspace) => ({ id: 'workspace-' + workspace.id, group: 'tabazing', icon: 'windows', after: 'switcher', when: () => state.workspace !== workspace.id,
      title: () => translate('workspaceSwitch', { name: workspaceLabel(workspace) }), keywords: () => translate('paletteKeywordsWorkspace'), subtitle: () => (workspace.key ? shiftAltKey(workspace.key) : ''), run: () => switchWorkspace(workspace.id) })),
    { id: 'workspace-all', group: 'tabazing', icon: 'windows', after: 'switcher', when: () => !!state.workspace, title: () => translate('workspaceAll'), keywords: () => translate('paletteKeywordsWorkspace'), subtitle: () => shiftAltKey(0), run: () => switchWorkspace(null) },
    { id: 'workspace-previous', group: 'tabazing', icon: 'back', after: 'switcher', when: () => !!previous && previous !== current, title: () => translate('paletteWorkspacePrevious', { name: workspaceLabel(previous) }), keywords: () => translate('paletteKeywordsWorkspace'), subtitle: () => shiftAltKey('`'), run: previousWorkspace },
    { id: 'workspace-new', group: 'tab', icon: 'plus', opensView: true, tab: true, when: () => isMemberUrl(urlOf(sourceTab())), title: () => translate('paletteWorkspaceNew'), keywords: () => translate('paletteKeywordsWorkspace'), run: (tab) => newWorkspaceForm(adding([tab]), elements.search) },
    { id: 'workspace-save-window', group: 'tabazing', icon: 'window', opensView: true, when: () => memberTabsOf(CONTEXT.sourceWindow).length > 0, title: () => translate('paletteWorkspaceSaveWindow'), keywords: () => translate('paletteKeywordsWorkspace'),
      subtitle: () => translate('tabs', { count: memberTabsOf(CONTEXT.sourceWindow).length }), run: saveWindowAsWorkspace },
    { id: 'workspace-add', group: 'tab', icon: 'windows', opensView: true, tab: true, when: () => isMemberUrl(urlOf(sourceTab())), title: () => translate('paletteWorkspaceAdd'), keywords: () => translate('paletteKeywordsWorkspace'), run: (tab) => addToWorkspaceMenu(adding([tab]), elements.search) },
    { id: 'workspace-close', group: 'tabazing', icon: 'close', opensView: true, when: () => !!current && openCount(workspaceMembership(), current.id) > 0, title: () => translate('paletteWorkspaceClose', { name: workspaceLabel(current) }), keywords: () => translate('paletteKeywordsWorkspace'), run: () => closeWorkspace(current.id) },
    { id: 'workspace-open-closed', group: 'tabazing', icon: 'history', after: 'switcher', when: () => closedCount() > 0, title: () => translate('paletteWorkspaceOpenClosed', { name: workspaceLabel(current) }), keywords: () => translate('paletteKeywordsWorkspace'),
      subtitle: () => translate('tabs', { count: closedCount() }), run: () => openClosedMembers(current.id) },
  ];
}

function duplicatesView(on) {
  state.duplicatesView = on;
  state.picked.clear();
  refresh({ keepKey: '-' });
  toTop();
}

// Small note at the bottom of the switcher ("Copied 5 links"), optionally with one button ("Undo"). It sits
// above the actions bar while that shows (never over it), and waits while the pointer or the focus is on it,
// so its Undo can't run away. Screen readers hear it from the live region (#live-status), which is always
// there: one that shows up together with its text is often not read.
let toastTimer = null;
let toastAction = null; // the shown toast's button action (Undo), while it shows
let toastLeft = 0;   // how long the shown toast still stays (paused while hovered or focused)
let toastFrom = 0;
function toast(text, error, action) {
  if (error) console.warn('[Windowful tabs]', error && error.message);
  elements.toast.textContent = text;
  elements.live.textContent = action ? text + '. ' + action.label : text;
  toastAction = action ? action.run : null;
  if (action) {
    const button = makeElement('button', 'toast-action', action.label, 'toast-action');
    button.type = 'button';
    button.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) toastUndo(); });
    elements.toast.append(button);
  }
  elements.toast.hidden = false;
  placeToast();
  toastLeft = action ? 5000 : 2600;
  toastRun();
}
function toastRun() {
  clearTimeout(toastTimer);
  toastFrom = performance.now();
  toastTimer = setTimeout(() => { elements.toast.hidden = true; toastAction = null; }, toastLeft);
}
function toastPause() {
  if (elements.toast.hidden || toastLeft <= 0) return;
  clearTimeout(toastTimer);
  toastTimer = null;
  toastLeft = Math.max(1500, toastLeft - (performance.now() - toastFrom)); // a moment to read it once let go
}
function toastResume() {
  if (elements.toast.hidden || toastTimer || elements.toast.matches(':hover') || elements.toast.contains(document.activeElement)) return;
  toastRun();
}
// Above the actions bar while it shows, else at the bottom.
function placeToast() {
  elements.toast.style.bottom = (elements.actions.hidden ? 20 : 20 + elements.actions.offsetHeight + 12) + 'px';
  elements.toast.classList.toggle('lifted', !elements.actions.hidden);
}
// The shown toast's button (Undo), from its click or a key. False when no toast offers one.
function toastUndo() {
  const action = toastAction;
  if (!action || elements.toast.hidden) return false;
  elements.toast.hidden = true;
  toastAction = null;
  action();
  return true;
}

// ---- undo: Ctrl+Z (or Undo in the note that follows) takes back what was last done here: closing tabs,
// merging windows, moving tabs to a new window, moving tabs along their window, sorting or grouping a window's tabs.
// Several tabs at once come back together, each in its own window and place, pinned as before. `kind`: 'close' |
// 'merge' | 'move' | 'order' (`tabs`: every tab of the windows it rearranged; `count`: how many it moved) | 'members'
// (`tabs`: the tabs taken out of the workspace `workspaceId`, given in `details`, which go back in it: putMembersBack) |
// 'workspace' (a workspace deleted, `tabs` its tabs: restoreWorkspace) | 'workspace-move' (one of a workspace's tabs moved
// to another one: moveBackToWorkspace).
// A tab in a group keeps the group's id, name and colour: it goes back into it (regroup).
const undoRecord = (tabs) => tabs.map((x) => {
  const group = x.groupId >= 0 ? state.groups.get(x.groupId) : null;
  return { id: x.id, url: urlOf(x), windowId: x.windowId, index: x.index, pinned: !!x.pinned, ...(group ? { group: { id: group.id, title: group.title || '', color: groupColor(group) } } : {}) };
});
function pushUndo(tabs, kind = 'close', said = null, count = tabs.length, details = {}) {
  if (!tabs.length && kind !== 'workspace') return; // (a workspace with no tabs comes back too)
  state.undo.push({ ...details, kind, tabs, count, at: Date.now(), inGroup: state.group }); // (the group view it was done in: Undo goes back to it)
  if (state.undo.length > 20) state.undo.shift();
  undoToast(said || (kind === 'close' ? translate('closedCount', { count }) : kind === 'merge' ? translate('mergedCount', { count }) : translate('movedCount', { count })));
}
const undoToast = (text) => toast(text, null, { label: translate('undo') + (IS_MAC ? ' (⌘Z)' : ' (Ctrl+Z)'), run: undoLast });
async function undoLast() {
  const undoEntry = state.undo.pop();
  if (!undoEntry || state.done) return toast(translate('undoNothing'));
  if (undoEntry.kind === 'members') return putMembersBack(undoEntry.workspaceId, undoEntry.tabs);
  if (undoEntry.kind === 'workspace') return restoreWorkspace(undoEntry);
  if (undoEntry.kind === 'workspace-move') return moveBackToWorkspace(undoEntry);
  const closed = undoEntry.kind === 'close';
  const known = new Set(state.tabs.map((x) => x.id));
  try {
    const wasIn = undoEntry.inGroup !== null && undoEntry.inGroup !== undefined;
    const groupGone = wasIn && chrome.tabGroups && !(await chrome.tabGroups.get(undoEntry.inGroup).catch(() => null));
    const groups = closed ? await reopenAt(undoEntry.tabs, undoEntry.at) : undoEntry.kind === 'order' ? await restoreOrder(undoEntry.tabs) : await moveBack(undoEntry.tabs);
    // Done in a group view whose group went with it (its last tab closed): back in the group as it is again. (One
    // still there was left since: the view stays where it is now.)
    if (groupGone && groups && groups.has(undoEntry.inGroup)) { state.group = groups.get(undoEntry.inGroup); await setGroup(state.group).catch(() => {}); }
    toast(translate(closed ? 'reopenedCount' : 'movedBackCount', { count: undoEntry.count || undoEntry.tabs.length }));
  } catch (error) { toast(translate('errorUndo'), error); }
  await loadClosed();
  // The tab it brought back (a move: the first tab moved back) is selected, as it was before. (Tabs put back in their
  // order: the selection stays.)
  await reload(() => { const back = closed ? state.tabs.find((x) => !known.has(x.id)) : undoEntry.kind === 'order' ? null : undoEntry.tabs[0]; return back && 't' + back.id; });
}
// Reopen closed tabs (undoRecord) where they were. One Chrome still lists as recently closed, closed within
// UNDO_SESSION_MILLISECONDS of `at` (when Windowful tabs closed it), comes back through Chrome, with its back/forward history.
// Chrome shows a tab it restores, so each window then shows the tab it showed before. The others are opened
// afresh, in the background. Over a page (the overlay) a tab of its own window is too: Chrome showing it would hide
// the page, and Windowful tabs with it. Chrome's entry for it is then taken off "Recently closed" (the tab is open again).
const UNDO_SESSION_MILLISECONDS = 10000;
async function reopenAt(group, at = 0) {
  const sessions = at ? await chrome.sessions.getRecentlyClosed({ maxResults: 25 }).catch(() => []) : [];
  const used = new Set();
  const restoredWindows = new Set(); // windows a restore showed a tab in
  const made = []; // [{ x, tab }] what came back, for regroup
  const hidden = {}; // Chrome's entries for tabs opened afresh instead
  for (const x of [...group].sort((firstTab, secondTab) => firstTab.index - secondTab.index)) {
    const session = sessions.find((session) => session.tab && !used.has(session.tab.sessionId) && normalizeUrl(urlOf(session.tab)) === normalizeUrl(x.url)
      && Math.abs(closedTime(session) - at) <= UNDO_SESSION_MILLISECONDS);
    if (session && CONTEXT.mode === 'overlay' && x.windowId === CONTEXT.sourceWindow) { used.add(session.tab.sessionId); hidden[closedKey({ url: x.url })] = closedTime(session); }
    else if (session) {
      used.add(session.tab.sessionId);
      asking = true; // Chrome shows the restored tab for a moment: that is not the user leaving
      try { const restoredSession = await chrome.sessions.restore(session.tab.sessionId); restoredWindows.add(x.windowId); made.push({ x, tab: restoredSession && restoredSession.tab }); continue; } catch {}
    }
    try { made.push({ x, tab: await chrome.tabs.create({ url: x.url, windowId: x.windowId, index: x.index, pinned: x.pinned, active: false }) }); }
    catch { made.push({ x, tab: await chrome.tabs.create({ url: x.url, windowId: CONTEXT.sourceWindow, active: false }).catch(() => null) }); } // its window is gone
  }
  if (Object.keys(hidden).length) state.closedHidden = await hideClosed(hidden).catch(() => state.closedHidden);
  const groups = await regroup(made);
  for (const x of state.tabs) if (x.active && restoredWindows.has(x.windowId)) await chrome.tabs.update(x.id, { active: true }).catch(() => {});
  if (used.size) { asking = false; window.focus(); }
  return groups;
}
// Tabs an undo brought back or moved back ([{ x: undoRecord entry, tab }]) that were in a group go back into it, in
// the window they are in now (utils/groups.js putInGroup: the same group while it is still there, else one of the
// same name and colour, else a new one). One Chrome put in a group itself is left there. Resolves to old group id ->
// its id now.
async function regroup(made) {
  const out = new Map();
  if (!chrome.tabs.group || !chrome.tabGroups) return out;
  const byGroup = new Map(); // old id + window -> { g, win, ids }
  for (const { x, tab } of made) {
    if (!x.group || !tab || !Number.isInteger(tab.id)) continue;
    const now = await chrome.tabs.get(tab.id).catch(() => null);
    if (!now) continue;
    if (now.groupId >= 0) { out.set(x.group.id, now.groupId); continue; }
    const groupKey = x.group.id + ':' + now.windowId;
    if (!byGroup.has(groupKey)) byGroup.set(groupKey, { g: x.group, window: now.windowId, ids: [] });
    byGroup.get(groupKey).ids.push(tab.id);
  }
  for (const { g: group, window: windowId, ids: tabIds } of byGroup.values()) {
    try { out.set(group.id, await putInGroup(tabIds, group, windowId)); }
    catch (error) { console.warn('[Windowful tabs] could not put tabs back in their group:', error && error.message); }
  }
  return out;
}
// Put moved tabs (undoRecord) back in their windows and places: the undo of a merge or of "Move to new window".
// A window that closed meanwhile (a merge empties it) is made again, behind Windowful tabs.
async function moveBack(tabs) {
  const open = new Set((await chrome.windows.getAll({ windowTypes: ['normal'] }).catch(() => [])).map((browserWindow) => browserWindow.id));
  const tabsByWindow = new Map();
  for (const x of tabs) { if (!tabsByWindow.has(x.windowId)) tabsByWindow.set(x.windowId, []); tabsByWindow.get(x.windowId).push(x); }
  for (const [windowId, list] of tabsByWindow) {
    list.sort((firstTab, secondTab) => firstTab.index - secondTab.index);
    let target = windowId, rest = list;
    if (!open.has(windowId)) {
      asking = true; // a new window may take the focus for a moment
      try { target = (await chrome.windows.create({ tabId: list[0].id, focused: false })).id; rest = list.slice(1); }
      finally { asking = false; }
    }
    for (const x of rest) await chrome.tabs.move(x.id, { windowId: target, index: x.index });
    for (const x of list) if (x.pinned) await chrome.tabs.update(x.id, { pinned: true }).catch(() => {});
  }
  window.focus();
  return regroup(tabs.map((x) => ({ x, tab: { id: x.id } }))); // (moving a tab to another window takes it out of its group)
}

// Does this card show one of these tab ids (its own, or one in its group tile's picture)?
const showsTab = (entry, tabIds) => (entry.kind === 'tab' ? tabIds.has(entry.tab.id) : entry.kind === 'group' && entry.tabs.slice(0, 4).some((x) => tabIds.has(x.id)));
// Draw what arrived meanwhile: some tabs' cards (`ids`, new previews), or everything (refresh).
function drawLater(tabIds) {
  if (!tabIds) return refresh();
  const set = new Set(tabIds);
  redraw((entry) => showsTab(entry, set));
}

// Reload the tab list after Chrome has acted (pin, mute, move...), keeping the selection.
// `pick`: the key of the card to select afterwards (null: the one selected now).
async function reload(pick = null) {
  if (state.done) return;
  const key = (state.entries[state.selected] || {}).key;
  await load();
  await loadExtras();
  if (!state.done) refresh({ keepKey: (pick && pick()) || key });
}

// `show`: the tab to show when the one Windowful tabs is drawn over closes too (the one "Close other tabs" keeps).
// Windowful tabs closes with that one before it can offer Undo: its next open offers it (offerUndoLeft).
async function closeMany(tabs, { show = null } = {}) {
  const tabIds = tabs.map((x) => x.id);
  const includesOwnTab = CONTEXT.mode === 'overlay' && tabIds.includes(CONTEXT.sourceTab); // closing the tab we sit on closes us: do it last
  const undo = undoRecord(tabs);
  const at = Date.now();
  await chrome.tabs.remove(tabIds.filter((id) => !includesOwnTab || id !== CONTEXT.sourceTab));
  tabIds.forEach((id) => state.picked.delete(id)); // (the other cards keep their ticks)
  if (includesOwnTab) {
    await chrome.storage.session.set({ [KEY.CLOSED_UNDO]: { at, tabs: undo } }).catch(() => {});
    if (show) await chrome.tabs.update(show.id, { active: true }).catch(() => {});
    return chrome.tabs.remove(CONTEXT.sourceTab);
  }
  tabIds.forEach((id) => { state.tabs = state.tabs.filter((x) => x.id !== id); });
  pushUndo(undo);
  setTimeout(async () => { await loadClosed(); await reload(); }, 200);
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch {}
  // Inside a web page's frame the page may not allow the clipboard API: the old way still works.
  const back = state.palette ? elements.paletteInput : elements.search; // where the focus goes back to
  elements.clip.value = text;
  elements.clip.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch {}
  elements.clip.value = '';
  back.focus({ preventScroll: true });
  return ok;
}
// Copy tabs' (or pages') addresses (`format` 'plain'), their titles and addresses as a Markdown list ('markdown'), or their
// titles ('title'): each one's own name (Rename…), else its page's title, else its host.
async function copyLinks(tabs, format) {
  const escapeMarkdown = (text) => String(text || '').replace(/([\[\]])/g, '\\$1');
  const name = (x) => customTitle(urlOf(x)) || x.title || hostOf(urlOf(x));
  const text = tabs.map((x) => (format === 'markdown' ? `- [${escapeMarkdown(name(x))}](${urlOf(x)})` : format === 'title' ? name(x) : urlOf(x))).join('\n');
  if (!(await copyText(text))) return toast(translate('copyFailed'));
  toast(format === 'title' ? translate('copiedTitle', { count: tabs.length }) : translate('copiedCount', { count: tabs.length }));
}

// Move tabs to a new window, in their order. It opens behind Windowful tabs, which stays, so the move can be undone;
// in an overlay, with the tab Windowful tabs is drawn over among them, Windowful tabs goes along to the new window and closes.
async function moveToNewWindow(tabs) {
  const undo = undoRecord(tabs);
  const includesOwnTab = CONTEXT.mode === 'overlay' && tabs.some((x) => x.id === CONTEXT.sourceTab);
  const [first, ...rest] = tabs;
  asking = true; // the new window may take the focus for a moment
  try {
    const newWindow = await chrome.windows.create({ tabId: first.id, focused: includesOwnTab });
    if (rest.length) await chrome.tabs.move(rest.map((x) => x.id), { windowId: newWindow.id, index: -1 });
    await regroup(undo.map((x) => ({ x, tab: { id: x.id } }))); // their groups go along (one of each, in the new window)
  } finally { asking = false; }
  state.picked.clear();
  if (includesOwnTab) return finish('switch');
  window.focus();
  await reload();
  pushUndo(undo, 'move');
}

// The header's "New tab" (and the palette's): a new tab in the window Windowful tabs was opened from. In the group view
// the header's goes into that group (and its window).
async function openNewTab({ group = null } = {}) {
  const targetGroup = group !== null ? state.groups.get(group) : null;
  const windowId = targetGroup ? targetGroup.windowId : CONTEXT.sourceWindow;
  try {
    if (CONTEXT.mode === 'window' || windowId !== CONTEXT.sourceWindow) await chrome.windows.update(windowId, { focused: true }).catch(() => {});
    const tab = await chrome.tabs.create({ windowId, active: true });
    if (targetGroup && chrome.tabs.group) await chrome.tabs.group({ tabIds: tab.id, groupId: targetGroup.id }).catch(() => {});
  } catch {}
  finish('switch');
}
// "Capture all previews" (the camera in the toolbar, or the palette): the background shows each tab without a
// preview for a moment, then opens Windowful tabs again; with nothing to capture, a note says so.
function captureAll() {
  const tabIds = missingPreviews().map((x) => x.id).slice(0, LIMITS.SWEEP_MAX_TABS);
  asking = true; // the progress window takes focus: that is not the user leaving
  return chrome.runtime.sendMessage({ type: MESSAGE.SWEEP, tabIds, reopen: CONTEXT.mode === 'overlay' ? CONTEXT.sourceTab : null })
    .then((response) => { asking = false; if (response && response.n) finish('switch'); else toast(translate('sweepNothing')); })
    .catch(() => { asking = false; toast(translate('errorCapture')); });
}
// A search began or changed (the box's or the palette's): the first one reads the bookmarks and recent history
// (once, unless Settings -> Search leaves them out); Chrome's history search reaches older pages a moment later.
function startSearch(query) {
  if (query && state.choices === null && preference('learnSearch')) { state.choices = {}; getChoices().then((choices) => { state.choices = choices; if (!state.done && searchText()) renderSearch(); }).catch(() => {}); }
  if (query && state.marks === null && preference('searchBookmarks')) loadMarks();
  if (query && state.history === null && preference('searchHistory')) loadHistory();
  searchHistory(query);
  searchPages(query);
}

// ---- searching inside pages: the background has the text each open tab showed (utils/page-text.js) and answers with
// the tabs whose text has every word typed (three letters or more in all), a snippet around them. Asked once typing
// pauses; the answer is drawn when it comes, for the text it was asked for.
let pagesTimer = null;
function searchPages(text) {
  clearTimeout(pagesTimer);
  const words = parseQuery(text).text;
  if (words.replace(/\s/g, '').length < 3 || !preference('searchPages')) { state.pageText = { query: '', found: new Map() }; return; }
  state.pageText.waiting = text;
  pagesTimer = setTimeout(async () => {
    const reply = await chrome.runtime.sendMessage({ type: MESSAGE.FIND_TEXT, query: words }).catch(() => null);
    if (searchText() !== text || state.done) return;
    state.pageText = { query: text, found: new Map(((reply && reply.found) || []).filter((x) => x && Number.isInteger(x.tabId)).map((x) => [x.tabId, x])) };
    renderSearch();
  }, 100);
}

// ---- open or search from the box: what was typed, when nothing matches it (or Shift+Enter).

// Something that looks like an address opens as one; anything else is searched on Google (utils/web.js).
async function openFromBox(text) {
  const url = asUrl(text);
  try {
    if (CONTEXT.mode === 'window') await chrome.windows.update(CONTEXT.sourceWindow, { focused: true }).catch(() => {});
    await chrome.tabs.create({ url: url || googleUrl(text), windowId: CONTEXT.sourceWindow, active: true });
  } catch (error) { console.warn('[Windowful tabs] could not open from the search box:', error && error.message); }
  finish('switch');
}

// ---- the search dropdown: as you type, under the search box, one list of everything that matches (open
// tabs, archived tabs, bookmarks, recently closed, history), best match first, each with an icon saying where
// it comes from. With nothing found: a Google search (and "Open ..." first when the text looks like an
// address). ↑/↓ move, Enter opens, the mouse too.
const DROPDOWN_MAX = 14;
// Where a result comes from: its icon at the end of the title row, and which one comes first when two
// match equally well (lowest first): open tabs, then recently closed, archived, bookmarks, history.
const DROPDOWN_SOURCES = {
  tab: { rank: 0, icon: 'tab', label: 'sourceTab' },
  closed: { rank: 1, icon: 'history', label: 'recentlyClosed' },
  archived: { rank: 2, icon: 'archive', label: 'archivedLabel' },
  mark: { rank: 3, icon: 'bookmark', label: 'sourceMark' },
  visit: { rank: 4, icon: 'visited', label: 'dropdownHistory' },
  group: { rank: 0, icon: 'tab', label: 'sourceGroup' },
  member: { rank: 0.5, icon: 'windows', label: 'sourceWorkspace' }, // (a workspace's closed tab: before the same page closed, archived, bookmarked...)
};
async function loadMarks() {
  state.marks = [];
  if (!chrome.bookmarks) return;
  try {
    const out = [];
    const [tree, bookmarkNotes] = await Promise.all([chrome.bookmarks.getTree(), getBookmarkNotes().catch(() => state.bookmarkNotes || {})]);
    state.bookmarkNotes = bookmarkNotes;
    // Archived tabs have their own section: leave out the "Tabs Archive" folder in "Other bookmarks" (as utils/archive.js finds it).
    const kids = (tree[0] && tree[0].children) || [];
    const other = topFolder(kids, 'other') || kids[1] || kids[0];
    const archiveFolder = other && (other.children || []).find((node) => !node.url && node.title === ARCHIVE_FOLDER);
    const walk = (node, path) => {
      if (archiveFolder && node.id === archiveFolder.id) return;
      if (node.url) { if (/^(https?|file|ftp):/i.test(node.url)) out.push({ id: node.id, title: node.title || '', url: node.url, path: path.join(' › ') }); return; }
      for (const child of node.children || []) walk(child, node.title ? [...path, node.title] : path);
    };
    tree.forEach((root) => walk(root, []));
    state.marks = out;
  } catch { state.marks = []; }
  if (!state.done && searchText()) renderSearch();
}
// History (needs the history permission): the last 90 days read once and matched like everything else
// (typos and all), plus Chrome's own history search for what was typed, which reaches further back.
const historyEntryOf = (x) => ({ url: x.url, title: x.title || '', t: x.lastVisitTime || 0, n: x.visitCount || 0 });
async function loadHistory() {
  state.history = [];
  if (!chrome.history) return;
  try {
    const items = await chrome.history.search({ text: '', startTime: Date.now() - 90 * 864e5, maxResults: 5000 });
    state.history = items.filter((x) => /^(https?|file|ftp):/i.test(x.url || '')).map(historyEntryOf);
  } catch { state.history = []; }
  if (!state.done && searchText()) renderSearch();
}
let historyTimer = null;
function searchHistory(query) {
  clearTimeout(historyTimer);
  if (!query || !chrome.history || !preference('searchHistory')) { state.historyQuery = { query: '', items: [] }; return; }
  historyTimer = setTimeout(async () => {
    try {
      const items = await chrome.history.search({ text: query, startTime: 0, maxResults: 60 });
      if (searchText() !== query || state.done) return;
      state.historyQuery = { query, items: items.filter((x) => /^(https?|file|ftp):/i.test(x.url || '')).map(historyEntryOf) };
      renderSearch();
    } catch {}
  }, 120);
}
// What is being searched for: the palette's text while it shows, else the search box's (trimmed).
const searchText = () => (state.palette ? paletteQuery().typed : state.query.trim());
// Draw the results again (a source finished loading): in the palette while it shows, else the dropdown.
const renderSearch = () => (state.palette ? renderPalette() : renderDropdown());
// Every history entry (the last 90 days, and Chrome's own search for the text), once per page, newest first.
// Built again only when one of the two lists changes. `text`: the text searched for (trimmed).
let historyMemo = { history: undefined, historyQuery: undefined, items: [] };
function historyItems(text = state.query.trim()) {
  const historyQuery = state.historyQuery.query === text ? state.historyQuery : null;
  if (historyMemo.history === state.history && historyMemo.historyQuery === historyQuery) return historyMemo.items;
  const byUrl = new Map();
  for (const x of [...(state.history || []), ...(historyQuery ? historyQuery.items : [])]) {
    const key = urlKey(x.url);
    if (key && !byUrl.has(key)) byUrl.set(key, x);
  }
  historyMemo = { history: state.history, historyQuery, items: [...byUrl.values()].sort((firstEntry, secondEntry) => secondEntry.t - firstEntry.t) };
  return historyMemo.items;
}
// normalizeUrl, remembered (it parses the URL): the same thousands of addresses come up on every keystroke.
const urlKeys = new Map();
function urlKey(url) {
  let key = urlKeys.get(url);
  if (key === undefined) {
    key = normalizeUrl(url) || url;
    if (urlKeys.size > 50000) urlKeys.clear();
    urlKeys.set(url, key);
  }
  return key;
}
// Bookmarks and history can be thousands of pages. While the text only grows (another letter or word), the
// pages that matched before are the ones worth scoring; once typing pauses, all of them are scored again
// (a typo match can show up only then). [{ item, score }] in the list's own order.
const bigHits = {}; // source -> { items, q, hits }
let fullTimer = null;
function scoreBig(name, items, query, score) {
  const cached = bigHits[name];
  if (cached && cached.items === items && cached.query === query && cached.notes === state.notes) return cached.hits;
  const narrow = !!cached && cached.items === items && cached.notes === state.notes && !!cached.query && query.startsWith(cached.query); // (a note written meanwhile: all again)
  const hits = [];
  for (const it of narrow ? cached.hits.map((x) => x.item) : items) { const scoreValue = score(it); if (scoreValue > 0) hits.push({ item: it, score: scoreValue }); }
  bigHits[name] = { items, query, hits, notes: state.notes };
  if (narrow) { clearTimeout(fullTimer); fullTimer = setTimeout(fullPass, 160); }
  return hits;
}
function fullPass() {
  if (state.done) return;
  for (const cached of Object.values(bigHits)) cached.query = ''; // the next scoring reads every page
  renderSearch();
}
const NONE = [];

// All the sources in one list, scored the same way (searchScore: more and better word matches, more points).
// A page found in several places is listed once, as the most useful of them (an open tab before its
// bookmark, ...), with the best score any of them got. Ties: that order, then each source's own order.
// `text`: what was typed (the search box's, or the command palette's: both show the same results). Its "in:" and
// "site:" (utils/query.js) keep the results of one kind or one site; `source`: the search's filter buttons' choice.
// The rows carry `counts` (how many there are of each kind, before the filter) and `source` (the kind shown).
const ROW_SOURCES = { tab: 'tabs', group: 'tabs', closed: 'closed', member: 'workspace', archived: 'archive', mark: 'bookmarks', visit: 'history' };
// The filters a result is found under: its kind's; a workspace's closed tab closed recently, Closed's too.
const rowSources = (row) => (row.kind === 'member' && row.closed ? [ROW_SOURCES.member, ROW_SOURCES.closed] : [ROW_SOURCES[row.kind]]);
const PAGE_ROWS = 3; // rows kept for tabs found by their text only, among the best of everything
const LEARNED_MIN = 0.3; // a choice counts for this much at least (one choice: for about three weeks)
const frecency = (visit) => Math.min(0.8, Math.log10(1 + (visit.n || 0)) / 3) + (Date.now() - (visit.t || 0) < DAY_MILLISECONDS ? 0.15 : 0);
// The first `limit` of `rows` in `order` (which never finds two the same): what sorting them all would put first, without
// sorting the thousands of rows a keystroke can find (each kept in its place among those first ones only).
function firstRows(rows, order, limit) {
  const out = [];
  if (limit <= 0) return out;
  for (const row of rows) {
    if (out.length === limit && order(row, out[limit - 1]) >= 0) continue;
    let low = 0, high = out.length;
    while (low < high) { const middle = (low + high) >> 1; if (order(row, out[middle]) < 0) high = middle; else low = middle + 1; }
    out.splice(low, 0, row);
    if (out.length > limit) out.pop();
  }
  return out;
}
function dropdownRows(text = state.query, { source = 'all' } = {}) {
  const typed = text.trim();
  const { query, site, source: typedSource } = searchWords(typed);
  if (!query && !site) return [];
  const from = typedSource || source;
  const { found, foundClosed } = foundFor(typed.toLowerCase());
  const best = new Map();
  let order = 0;
  // `tier`: where it matched (matchTier: its note, its title, else only its address), which decides first; with only a
  // "site:", everything on that site matches alike.
  // (A workspace's closed tab that is also among the recently closed ones keeps that one: it is a result of both kinds.)
  const add = (key, score, row, tier) => {
    if (score <= 0) return;
    const x = { ...row, key, score, tier, rank: DROPDOWN_SOURCES[row.kind].rank, order: order++ };
    const current = best.get(key);
    if (!current) return best.set(key, x);
    if (x.rank < current.rank) best.set(key, { ...x, score: Math.max(score, current.score), tier: Math.max(tier, current.tier), inPage: current.inPage, ...(x.kind === 'member' && current.kind === 'closed' ? { closed: current.closed } : {}) });
    else {
      current.score = Math.max(score, current.score);
      current.tier = Math.max(tier, current.tier);
      if (current.kind === 'member' && x.kind === 'closed') current.closed = x.closed;
    }
  };
  const scoreOf = (...fields) => (query ? searchScore(query, ...fields) : 1);
  const tierOf = (title, ...notes) => (query ? pageTier(query, title, ...notes) : 1);
  const namedTierOf = (title, url, ...notes) => (query ? namedTier(query, title, url, ...notes) : 1); // (a page with a name of its own: by it too)
  for (const entry of found) add(urlKey(urlOf(entry.tab)), scoreOf(customTitle(urlOf(entry.tab)), entry.tab.title, urlOf(entry.tab), noteOf(urlOf(entry.tab)), siteField(urlOf(entry.tab)), tabStatus(entry.tab)), { kind: 'tab', entry }, namedTierOf(entry.tab.title, urlOf(entry.tab), noteOf(urlOf(entry.tab))));
  // Tabs whose text has the words (searching inside pages), with their snippet: below what matched by its title or
  // address (tier 0), and a few kept among the best of everything (PAGE_ROWS).
  const answered = state.pageText.query && (typed === state.pageText.query || typed.startsWith(state.pageText.query));
  if (preference('searchPages') && answered && state.pageText.found.size) {
    for (const tab of state.tabs) {
      const hit = state.pageText.found.get(tab.id);
      if (!hit || !onSite(urlOf(tab), site)) continue;
      const key = urlKey(urlOf(tab)), current = best.get(key);
      if (current && current.kind === 'tab') current.inPage = hit; // (found by its title too: its text comes along, shown under "In pages")
      else add(key, 1 + Math.min(hit.hits, 9) / 10, { kind: 'tab', entry: entryOf(tab), inPage: hit }, 0);
    }
  }
  // Tab groups by their name (Enter opens the group), just above their tabs that match as well.
  if (preference('showGroups') && query && !site) {
    for (const group of state.groups.values()) {
      const score = searchScore(query, groupName(group));
      const tabs = score > 0 ? state.tabs.filter((x) => x.groupId === group.id) : NONE;
      if (tabs.length) add('g' + group.id, score + 1, { kind: 'group', group, tabs }, pageTier(query, groupName(group)));
    }
  }
  if (preference('searchClosed')) {
    for (const closedEntry of foundClosed) {
      const fields = closedEntry.fields.filter(([, url]) => onSite(url, site));
      const score = Math.max(0, ...fields.map(([title, url]) => scoreOf(customTitle(url), title, url, noteOf(url), siteField(url), pageStatus(url, 'closed'))));
      const tier = Math.max(0, ...fields.map(([title, url]) => namedTierOf(title, url, noteOf(url))));
      add(closedEntry.kind === 'window' ? 'w:' + closedEntry.id : urlKey(closedEntry.url), score, { kind: 'closed', closed: closedEntry }, tier);
    }
  }
  // The workspaces' closed tabs, each with the workspace it is in (choosing one opens it there).
  // (As scoreOf and namedTierOf, from the fields closedMemberList keeps.)
  if (state.workspaces.length) {
    const scoreMember = (item) => (onSite(item.member.url, site) ? scoreOf(item.name, item.title, item.url, item.note, item.site, item.status) : 0);
    const memberTier = (item) => (query ? Math.max(pageTier(query, item.title, item.note), item.name ? pageTier(query, item.name, item.note) : 0) : 1);
    for (const { item, score } of scoreBig('members', closedMemberList(), site + '\u0001' + query, scoreMember)) {
      add(item.key, score, { kind: 'member', workspace: item.workspace, member: item.member }, memberTier(item));
    }
  }
  // A note is found wherever its page turns up (archived, bookmarked, visited), as on an open tab.
  if (preference('searchArchive')) {
    for (const archivedEntry of state.archived || NONE) {
      if (!onSite(archivedEntry.url, site)) continue;
      const score = scoreOf(customTitle(archivedEntry.url), archivedEntry.title, archivedEntry.url, noteOf(archivedEntry.url), siteField(archivedEntry.url), pageStatus(archivedEntry.url, 'archived'));
      if (score > 0) add(urlKey(archivedEntry.url), score, { kind: 'archived', archived: archivedEntry }, namedTierOf(archivedEntry.title, archivedEntry.url, noteOf(archivedEntry.url)));
    }
  }
  // Bookmarks and history only while Settings -> Search includes them. (Their scores are remembered per site and text.)
  const marks = preference('searchBookmarks'), historyEnabled = preference('searchHistory');
  const scoreKey = site + '\u0001' + query;
  if (marks) for (const { item: bookmark, score } of scoreBig('marks', state.marks || NONE, scoreKey, (bookmark) => (onSite(bookmark.url, site) ? scoreOf(bookmark.title, bookmark.url, bookmark.path, noteOf(bookmark.url), bookmarkNoteOf(bookmark.id), pageStatus(bookmark.url, 'bookmarked')) : 0))) add(urlKey(bookmark.url), score, { kind: 'mark', bookmark }, tierOf(bookmark.title, noteOf(bookmark.url), bookmarkNoteOf(bookmark.id)));
  // (A page of the history visited often, or today, comes before one that matches as well: frecency, as a tie-break.)
  if (historyEnabled) for (const { item: x, score } of scoreBig('history', historyItems(typed), scoreKey, (x) => (onSite(x.url, site) ? scoreOf(x.title, x.url, noteOf(x.url), pageStatus(x.url, 'visited')) : 0))) add(urlKey(x.url), score, { kind: 'visit', visit: x, frecency: frecency(x) }, tierOf(x.title, noteOf(x.url)));
  // In the group view the group's own tabs come first; then what was chosen before for these words (or the start of
  // them, the search learns: utils/choices.js), the most chosen first; then the rest.
  const mine = (row) => (state.inGroup !== null && row.kind === 'tab' && row.entry.tab.groupId === state.inGroup ? 1 : 0);
  const chosen = preference('learnSearch') && state.choices && query ? choiceWeights(state.choices, query) : {};
  for (const row of best.values()) row.learned = chosen[row.key] >= LEARNED_MIN ? chosen[row.key] : 0;
  const rowOrder = (firstRow, secondRow) => mine(secondRow) - mine(firstRow) || secondRow.learned - firstRow.learned || secondRow.tier - firstRow.tier || secondRow.score - firstRow.score || firstRow.rank - secondRow.rank || (secondRow.frecency || 0) - (firstRow.frecency || 0) || firstRow.order - secondRow.order;
  const all = [...best.values()];
  const counts = { all: all.length, pages: all.filter((row) => row.inPage).length };
  for (const row of all) for (const source of rowSources(row)) counts[source] = (counts[source] || 0) + 1;
  let rows;
  if (from === 'all') {
    // The best of everything, with a few tabs found by their text only (below the rest, which would crowd them out).
    const limit = preference('searchLimit') || DROPDOWN_MAX;
    rows = firstRows(all, rowOrder, limit);
    const textOnly = all.filter((row) => row.inPage && row.tier === 0).sort(rowOrder);
    const missing = textOnly.filter((row) => !rows.includes(row)).slice(0, Math.max(0, PAGE_ROWS - textOnly.filter((row) => rows.includes(row)).length));
    if (missing.length) rows = [...rows.slice(0, Math.max(0, limit - missing.length)), ...missing];
  } else rows = firstRows(all.filter((row) => (from === 'pages' ? !!row.inPage : rowSources(row).includes(from))), rowOrder, LIMITS.SEARCH_FILTERED);
  if (from === 'pages') rows = rows.map((row) => ({ ...row, textFirst: true })); // (each with its text, found by its title too)
  if (!rows.length && !(from === 'pages' && state.pageText.waiting === typed)) {
    const url = asUrl(typed);
    if (url) rows.push({ kind: 'url', url, key: 'url:' + url });
    rows.push({ kind: 'google', key: 'google' });
  }
  // No access to bookmarks or history: Chrome only turns on a new permission when the extension itself is
  // reloaded (an unpacked one picks up changed pages without that), so say so instead of skipping them silently.
  if (marks && !chrome.bookmarks) rows.push({ note: translate('dropdownNoMarks') });
  if (historyEnabled && !chrome.history) rows.push({ note: translate('dropdownNoHistory') });
  return Object.assign(rows, { counts, source: from });
}
// What a keystroke in the search box changes: the cards don't follow the search, so only the dropdown, the
// count and the actions bar.
let searchFrame = 0;
function flushSearch() {
  cancelAnimationFrame(searchFrame);
  searchFrame = 0;
  if (state.done) return;
  deriveSearch();
  deriveHits();
  markHits();
  renderDropdown();
  renderCount();
  renderActions();
  markEnd('search', 'keystroke');
}
// The search's results, hidden by a click elsewhere or a view, shown again (with text in the box). True when it did.
function showDropdownAgain() {
  if (!state.dropdown.hidden || !state.query.trim() || state.palette || document.documentElement.classList.contains('alttab')) return false;
  state.dropdown.hidden = false;
  renderDropdown();
  return true;
}
const dropdownShown = () => !state.palette && !state.dropdown.hidden && state.dropdown.items.length > 0 && !!state.query.trim() && !document.documentElement.classList.contains('alttab');

function dropdownMove(delta) {
  const itemCount = state.dropdown.items.length;
  state.dropdown.highlighted = (((state.dropdown.highlighted + delta) % itemCount) + itemCount) % itemCount;
  state.dropdown.highlightedKey = rowKey(state.dropdown.items[state.dropdown.highlighted]);
  dropdownHighlight();
}
// A result row's identity (its page, its action): the highlight moved onto a row stays on it when results that
// come in late (Chrome's history, the bookmarks) reorder the list, so Enter opens the row that was chosen.
const rowKey = (row) => (!row ? null : row.key || (row.kind === 'action' ? 'a:' + row.action.id : row.kind));
const keepHighlight = (dropdownState) => { if (!dropdownState.highlightedKey) return; const j = dropdownState.items.findIndex((row) => rowKey(row) === dropdownState.highlightedKey); if (j >= 0) dropdownState.highlighted = j; };
// Move the highlight without building the list again.
function dropdownHighlight(scroll = true) {
  const dropdownElement = document.querySelector('.dropdown');
  if (!dropdownElement) return;
  dropdownElement.querySelectorAll('.dropdown-row').forEach((x, index) => { x.classList.toggle('on', index === state.dropdown.highlighted); x.setAttribute('aria-selected', String(index === state.dropdown.highlighted)); });
  syncCombo();
  const on = dropdownElement.querySelector('.dropdown-row.on');
  if (on && scroll) on.scrollIntoView({ block: 'nearest' });
}
// A row's picture (its preview, else its favicon), made once per page and reused as the list is redrawn
// on every keystroke, so screenshots aren't decoded again and again.
const dropdownPictures = new Map();
function dropdownPicture(key, url, preview, className = 'dropdown-picture') {
  const cacheKey = className + '|' + key + '|' + (preview && preview.img ? preview.t || preview.img.length : '');
  let picture = dropdownPictures.get(cacheKey);
  if (!picture) {
    if (className === 'dropdown-icon') { picture = makeElement('img', 'dropdown-icon', null, 'dropdown-favicon'); picture.src = favicon(url); picture.alt = ''; }
    else {
      picture = makeElement('span', 'dropdown-picture', null, 'dropdown-picture');
      if (preview && preview.img) { const image = makeElement('img', '', null, 'dropdown-preview'); image.decoding = 'async'; image.src = preview.img; image.alt = ''; picture.append(image); }
      else { const image = makeElement('img', 'dropdown-favicon', null, 'dropdown-picture-favicon'); image.src = favicon(url); image.alt = ''; picture.append(image); }
    }
    if (dropdownPictures.size > 100) dropdownPictures.clear(); // each keeps its picture decoded
    dropdownPictures.set(cacheKey, picture);
  }
  return picture;
}
// A result's title row: the title, then any tags, then (at the far right) the icon of where it comes from
// (`src`: { icon, label }, DROPDOWN_SOURCES or the palette's own). `ql`: the search's words, marked in the title.
function dropdownTitleRow(title, source, queryLower, testid, ...tags) {
  const line = makeElement('span', 'dropdown-title-row', null, 'dropdown-title-row');
  line.append(typeof title === 'string' ? highlightSpan('dropdown-title', title, queryLower) : title, ...tags.filter(Boolean)); // (or a node of its own)
  const icon = makeElement('span', 'dropdown-source', null, testid);
  icon.append(svgOf(ICON[source.icon]));
  icon.title = translate(source.label);
  icon.setAttribute('role', 'img');
  icon.setAttribute('aria-label', translate(source.label));
  line.append(icon);
  return line;
}
// The note on a result's page, whatever the page is now (open, recently closed, archived, bookmarked, visited):
// when the search found the words in it, its text under the title (why it came up); else a "Note" tag by the title.
// `more`: other notes that count (a bookmark's own).
function noteBits(urls, queryLower, more = []) {
  const notes = [...urls.map(noteOf), ...more].filter(Boolean);
  const hit = notes.find((note) => fieldHit(queryLower, note));
  return {
    tag: notes.length && !hit ? makeElement('span', 'dropdown-tag', translate('noteTitle'), 'dropdown-note-tag') : null,
    line: hit ? highlightSpan('dropdown-subtitle dropdown-note-line', hit, queryLower) : null,
  };
}
// The tab group a tab is in, as a tag in the group's colour (not in the group view: they all are).
function groupTag(tab, className, testid) {
  const group = tab.groupId >= 0 && state.inGroup !== tab.groupId ? state.groups.get(tab.groupId) : null;
  if (!group) return null;
  const tag = makeElement('span', className + ' group-tag', groupName(group), testid);
  tag.dataset.groupColor = groupColor(group);
  return tag;
}
// One search result (a dropdownRows() row) as an option: the dropdown's and the command palette's are the same.
// `q`: the text searched for; `on`: highlighted; `id`: the option's id (aria-activedescendant points at it).
function dropdownRowElement(rowData, query, on, id) {
  const queryLower = parseQuery(query).text.toLowerCase(); // (the words are marked; "in:" and "site:" aren't words)
  const titleRow = (title, kind, ...tags) => dropdownTitleRow(title, DROPDOWN_SOURCES[kind], queryLower, 'dropdown-source-' + kind, ...tags);
  const row = makeElement('div', 'dropdown-row' + (on ? ' on' : ''), null, 'dropdown-row-' + rowData.kind);
  row.id = id;
  row.setAttribute('role', 'option');
  row.setAttribute('aria-selected', String(on));
  if (rowData.kind === 'tab') {
    const tab = rowData.entry.tab;
    const picture = dropdownPicture('t' + tab.id, urlOf(tab), rowData.entry.preview);
    const textElement = makeElement('span', 'dropdown-text', null, 'dropdown-text');
    const noteDetails = noteBits([urlOf(tab)], queryLower);
    const tabWindow = tab.windowId !== CONTEXT.sourceWindow && state.windows.find((x) => x.id === tab.windowId);
    // Found by its text (searching inside pages): the words where they are on the page, under its title.
    const pageLine = rowData.inPage && (rowData.tier === 0 || rowData.textFirst) ? highlightSpan('dropdown-subtitle dropdown-page-text', rowData.inPage.snippet, queryLower) : null;
    const named = customTitle(urlOf(tab)); // (a name of its own: its page's title follows its site, the search finds both)
    textElement.append(titleRow(tabName(tab), 'tab', noteDetails.tag, pageLine && makeElement('span', 'dropdown-tag', translate('searchSource', { source: 'pages' }), 'dropdown-page-tag'),
      siteTag(urlOf(tab), 'dropdown-tag', 'dropdown-site-tag'), groupTag(tab, 'dropdown-tag', 'dropdown-group-tag'), tabWindow && makeElement('span', 'dropdown-tag', tabWindow.label, 'dropdown-window-tag')),
      highlightSpan('dropdown-subtitle', [siteOf(urlOf(tab)), named && tab.title].filter(Boolean).join(' · '), queryLower));
    if (pageLine) textElement.append(pageLine);
    if (noteDetails.line) textElement.append(noteDetails.line);
    row.append(picture, textElement);
  } else if (rowData.kind === 'mark') {
    const icon = dropdownPicture(rowData.bookmark.url, rowData.bookmark.url, null, 'dropdown-icon');
    const textElement = makeElement('span', 'dropdown-text', null, 'dropdown-text');
    const noteDetails = noteBits([rowData.bookmark.url], queryLower, [bookmarkNoteOf(rowData.bookmark.id)]);
    textElement.append(titleRow(rowData.bookmark.title || siteOf(rowData.bookmark.url), 'mark', noteDetails.tag), highlightSpan('dropdown-subtitle', [siteOf(rowData.bookmark.url), rowData.bookmark.path].filter(Boolean).join(' · '), queryLower));
    if (noteDetails.line) textElement.append(noteDetails.line);
    row.append(icon, textElement);
  } else if (rowData.kind === 'archived') {
    const picture = dropdownPicture('a' + rowData.archived.id, rowData.archived.url, state.archivePreviews[urlKey(rowData.archived.url)]);
    const textElement = makeElement('span', 'dropdown-text', null, 'dropdown-text');
    const ago = rowData.archived.t ? timeAgo(rowData.archived.t / 1000) : '';
    const noteDetails = noteBits([rowData.archived.url], queryLower);
    textElement.append(titleRow(customTitle(rowData.archived.url) || rowData.archived.title || siteOf(rowData.archived.url), 'archived', noteDetails.tag, siteTag(rowData.archived.url, 'dropdown-tag', 'dropdown-site-tag')), highlightSpan('dropdown-subtitle', [siteOf(rowData.archived.url), ago].filter(Boolean).join(' · '), queryLower));
    if (noteDetails.line) textElement.append(noteDetails.line);
    row.append(picture, textElement);
  } else if (rowData.kind === 'closed') {
    const picture = dropdownPicture('c' + rowData.closed.id, rowData.closed.url, rowData.closed.preview);
    const textElement = makeElement('span', 'dropdown-text', null, 'dropdown-text');
    const ago = rowData.closed.timestamp ? timeAgo(rowData.closed.timestamp / 1000) : '';
    const noteDetails = noteBits(rowData.closed.fields.map(([, url]) => url), queryLower); // (a closed window: any of its tabs' notes)
    textElement.append(titleRow((rowData.closed.kind !== 'window' && customTitle(rowData.closed.url)) || rowData.closed.title || siteOf(rowData.closed.url), 'closed', noteDetails.tag, rowData.closed.kind !== 'window' && siteTag(rowData.closed.url, 'dropdown-tag', 'dropdown-site-tag')), highlightSpan('dropdown-subtitle', [rowData.closed.kind === 'window' ? '' : siteOf(rowData.closed.url), ago].filter(Boolean).join(' · '), queryLower));
    if (noteDetails.line) textElement.append(noteDetails.line);
    row.append(picture, textElement);
  } else if (rowData.kind === 'member') { // a workspace's closed tab: "In Shop" (in its colour) by its title; closed when, if recently
    const { member, workspace } = rowData;
    const picture = dropdownPicture('m' + workspace.id + '-' + member.id, member.url, state.memberPreviews[urlKey(member.url)]);
    const textElement = makeElement('span', 'dropdown-text', null, 'dropdown-text');
    const noteDetails = noteBits([member.url], queryLower);
    const inWorkspace = makeElement('span', 'dropdown-tag workspace-tag', translate('memberIn', { name: workspaceLabel(workspace) }), 'dropdown-workspace-tag');
    inWorkspace.dataset.groupColor = workspace.color;
    const ago = rowData.closed && rowData.closed.timestamp ? timeAgo(rowData.closed.timestamp / 1000) : '';
    textElement.append(titleRow(customTitle(member.url) || member.title || siteOf(member.url), 'member', inWorkspace, noteDetails.tag, siteTag(member.url, 'dropdown-tag', 'dropdown-site-tag')),
      highlightSpan('dropdown-subtitle', [siteOf(member.url), translate('closedLabel'), ago].filter(Boolean).join(' · '), queryLower));
    if (noteDetails.line) textElement.append(noteDetails.line);
    row.append(picture, textElement);
  } else if (rowData.kind === 'visit') {
    const icon = dropdownPicture(rowData.visit.url, rowData.visit.url, null, 'dropdown-icon');
    const textElement = makeElement('span', 'dropdown-text', null, 'dropdown-text');
    const when = rowData.visit.t ? translate('visitedAgo', { when: timeAgo(rowData.visit.t / 1000) }) : '';
    const noteDetails = noteBits([rowData.visit.url], queryLower);
    textElement.append(titleRow(rowData.visit.title || siteOf(rowData.visit.url), 'visit', noteDetails.tag), highlightSpan('dropdown-subtitle', [siteOf(rowData.visit.url), when].filter(Boolean).join(' · '), queryLower));
    if (noteDetails.line) textElement.append(noteDetails.line);
    row.append(icon, textElement);
  } else if (rowData.kind === 'group') { // its colour, its name, how many tabs, the first ones' titles
    const picture = makeElement('span', 'dropdown-picture dropdown-group', null, 'dropdown-group-picture');
    picture.dataset.groupColor = groupColor(rowData.group);
    picture.append(makeElement('span', 'group-dot', null, 'dropdown-group-dot'));
    const textElement = makeElement('span', 'dropdown-text', null, 'dropdown-text');
    textElement.append(titleRow(groupName(rowData.group), 'group', makeElement('span', 'dropdown-tag', translate('tabs', { count: rowData.tabs.length }), 'dropdown-group-count')),
      highlightSpan('dropdown-subtitle', rowData.tabs.slice(0, 4).map((x) => tabTitle(x) || siteOf(urlOf(x))).join(' · '), queryLower));
    row.append(picture, textElement);
  } else if (rowData.kind === 'url') {
    const icon = makeElement('img', 'dropdown-icon', null, 'dropdown-favicon');
    icon.src = favicon(rowData.url);
    icon.alt = '';
    row.append(icon, makeElement('span', 'dropdown-text dropdown-one-line', translate('dropdownOpen', { address: query }), 'dropdown-text'));
  } else {
    const icon = makeElement('span', 'dropdown-icon dropdown-google', 'G', 'dropdown-google-icon');
    icon.setAttribute('aria-hidden', 'true');
    row.append(icon, makeElement('span', 'dropdown-text dropdown-one-line', translate('dropdownGoogle', { text: query }), 'dropdown-text'));
  }
  return row;
}
function renderDropdown() {
  let dropdownElement = document.querySelector('.dropdown');
  const rows = state.query.trim() ? dropdownRows(state.query, { source: state.searchSource }) : [];
  state.dropdown.items = rows.filter((row) => row.kind);
  keepHighlight(state.dropdown);
  if (state.dropdown.highlighted >= state.dropdown.items.length) state.dropdown.highlighted = 0;
  if (!dropdownShown()) { if (dropdownElement) dropdownElement.remove(); const bar = document.querySelector('.dropdown-sources'); if (bar) bar.remove(); return syncCombo(); }
  if (!dropdownElement) {
    dropdownElement = makeElement('div', 'dropdown', null, 'search-dropdown');
    dropdownElement.setAttribute('role', 'listbox');
    dropdownElement.id = 'dropdown';
    dropdownElement.addEventListener('mousedown', (event) => event.preventDefault()); // keep the focus (and the caret) in the search box
    elements.app.append(dropdownElement);
  }
  const query = state.query.trim();
  let rowIndex = -1;
  // Like the cards, the pointer doesn't move the highlight (only ↑ / ↓ do): a row under it shows only its hover tint,
  // and a click opens it.
  dropdownElement.replaceChildren(...rows.map((rowData) => {
    if (rowData.note) return makeElement('div', 'dropdown-note', rowData.note, 'dropdown-notice');
    const i = ++rowIndex;
    const row = dropdownRowElement(rowData, query, i === state.dropdown.highlighted, 'dropdown-' + i);
    row.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) dropdownActivate(rowData); });
    onMiddleClick(row, () => dropdownMiddleClick(rowData));
    return row;
  }));
  syncCombo();
  // Under the search box, as wide as it (at least 460 px), within the window: the filter's buttons, then the list.
  const box = elements.search.closest('.search').getBoundingClientRect();
  const width = Math.min(window.innerWidth - 24, Math.max(460, box.width));
  const left = Math.max(12, Math.min(window.innerWidth - width - 12, box.left + box.width / 2 - width / 2)) + 'px';
  const sources = renderSources(rows);
  Object.assign(sources.style, { width: width + 'px', left, top: (box.bottom + 6) + 'px' });
  const top = box.bottom + 6 + sources.offsetHeight;
  Object.assign(dropdownElement.style, { width: width + 'px', left, top: top + 'px', maxHeight: Math.max(160, window.innerHeight - top - 24) + 'px' });
  const on = dropdownElement.querySelector('.dropdown-row.on');
  if (on) on.scrollIntoView({ block: 'nearest' });
}
// ---- the search's filter: a row of buttons on top of its results, one per kind (All, Tabs, In pages, Closed, Archive,
// Bookmarks, History: those Settings -> Search looks through), each with how many results it has. A press, or
// Alt+↓ / Alt+↑ from the search box, shows only that kind; "in:" typed in the box does the same (utils/query.js).
const sourceOn = (source) => source === 'all' || source === 'tabs' || (source === 'pages' ? preference('searchPages') : source === 'closed' ? preference('searchClosed') : source === 'workspace' ? state.workspaces.length > 0
  : source === 'archive' ? preference('searchArchive') : source === 'bookmarks' ? preference('searchBookmarks') && !!chrome.bookmarks : preference('searchHistory') && !!chrome.history);
function renderSources(rows) {
  let bar = document.querySelector('.dropdown-sources');
  if (!bar) {
    bar = makeElement('div', 'dropdown-sources', null, 'search-sources');
    bar.setAttribute('role', 'toolbar');
    bar.addEventListener('mousedown', (event) => event.preventDefault()); // the focus (and the caret) stay in the search box
    elements.app.append(bar);
  }
  bar.setAttribute('aria-label', translate('searchSourcesAria'));
  const counts = rows.counts || {}, shown = rows.source || state.searchSource;
  bar.replaceChildren(...SEARCH_SOURCES.filter(sourceOn).map((source) => {
    const count = counts[source] || 0;
    const button = makeElement('button', 'source-chip' + (count ? '' : ' none'), null, 'search-source-' + source);
    button.type = 'button';
    button.setAttribute('aria-pressed', String(source === shown));
    button.title = translate('searchSourcesTip', { key: IS_MAC ? '⌥↓ / ⌥↑' : 'Alt+↓ / Alt+↑' });
    button.append(makeElement('span', 'source-label', translate('searchSource', { source }), 'search-source-label'), makeElement('span', 'count-badge', String(count), 'search-source-count'));
    button.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) setSearchSource(source); });
    return button;
  }));
  return bar;
}
function setSearchSource(source) {
  if (!SEARCH_SOURCES.includes(source)) return;
  state.searchSource = source;
  state.dropdown.highlighted = 0;
  state.dropdown.highlightedKey = null;
  const focused = focusMark(); // (a button pressed from the keyboard is drawn again: the focus goes to the new one)
  renderDropdown();
  refocus(focused);
  elements.live.textContent = translate('searchSourceShown', { source, count: state.dropdown.items.filter((row) => row.kind !== 'url' && row.kind !== 'google').length });
}
// Alt+↓ / Alt+↑: the next or the one before, among those shown.
function cycleSearchSource(direction) {
  const on = SEARCH_SOURCES.filter(sourceOn);
  const at = on.indexOf(state.searchSource);
  setSearchSource(on[(Math.max(0, at) + direction + on.length) % on.length]);
}
// `text`: what was typed (the search box's, or the palette's), for "Open …" and "Search Google for …".
async function dropdownActivate(row, text = state.query.trim()) {
  if (!row || state.done) return;
  // The search learns what was chosen for these words. Told to the background, which keeps it: this page may close now.
  if (row.key && row.kind !== 'url' && row.kind !== 'google' && preference('learnSearch')) chrome.runtime.sendMessage({ type: MESSAGE.CHOICE, typed: parseQuery(text).text, key: row.key }).catch(() => {});
  if (row.kind === 'closed') return restoreClosed(row.closed);
  if (row.kind === 'member') return openMembers(row.workspace.id, [row.member.id]); // (in its workspace's window, as from its card)
  if (row.kind === 'group') { if (state.palette) exitPalette(); return enterGroup(row.group.id); }
  if (row.kind === 'archived') return openArchived(row.archived);
  if (row.kind === 'tab') {
    const i = state.entries.findIndex((entry) => entry.key === row.entry.key); // its card, when the cards show it
    if (i >= 0) return choose(i);
    try { await chrome.tabs.update(row.entry.tab.id, { active: true }); await chrome.windows.update(row.entry.tab.windowId, { focused: true }); } catch {}
    return finish('switch');
  }
  if (row.kind === 'mark') return openPage(row.bookmark.url);
  if (row.kind === 'visit') return openPage(row.visit.url);
  return openFromBox(text); // 'url' and 'google'

}
// A middle-click on a result: as on its card, a tab (or a group's tabs) closes and a recently closed page leaves the
// list; a bookmark or a visited page opens behind Windowful tabs, which stays.
function dropdownMiddleClick(row) {
  if (state.done) return;
  if (row.kind === 'tab') return closeTab(row.entry);
  if (row.kind === 'group') return closeTab(groupEntry(row.group));
  if (row.kind === 'closed') return forgetClosed({ item: row.closed });
  if (row.kind === 'member') return openMembers(row.workspace.id, [row.member.id], { focus: false });
  const url = row.kind === 'mark' ? row.bookmark.url : row.kind === 'visit' ? row.visit.url : null;
  if (url) historyBehind({ url }).catch((error) => toast(translate('actionFailed'), error));
}
// A recently closed page from Windowful tabs' own log (no history to restore): a new tab in the window Windowful tabs was
// opened from, back in the tab group it was in (Chrome's own restore does that itself).
async function reopenPage(closedEntry, { active }) {
  const tab = await chrome.tabs.create({ url: closedEntry.url, windowId: CONTEXT.sourceWindow, active });
  if (closedEntry.group) await putInGroup([tab.id], closedEntry.group, CONTEXT.sourceWindow).catch(() => {});
  return tab;
}
// The group a tab is in, as kept for it to come back to (a snooze, the closed-tabs log): { id, title, color } or null.
const groupFor = (tab) => (tab.groupId >= 0 ? groupOf(state.groups.get(tab.groupId)) : null);

// Reopen a recently closed tab (or window), into the window Windowful tabs was opened from; Chrome's own
// entries come back with their history.
async function restoreClosed(closedEntry) {
  try {
    if (CONTEXT.mode === 'window') await chrome.windows.update(CONTEXT.sourceWindow, { focused: true }).catch(() => {});
    if (closedEntry.session) await chrome.sessions.restore((closedEntry.session.tab || closedEntry.session.window).sessionId);
    else await reopenPage(closedEntry, { active: true });
    finish('restore');
  } catch (error) {
    console.warn('[Windowful tabs] could not reopen:', error && error.message);
    finish('cancel');
  }
}
// A page by address: its tab if one is open, else a new tab in the window Windowful tabs was opened from.
async function openPage(url) {
  const key = normalizeUrl(url);
  const tab = state.tabs.find((x) => normalizeUrl(urlOf(x)) === key);
  try {
    if (tab) {
      await chrome.tabs.update(tab.id, { active: true });
      if (CONTEXT.mode === 'window' || tab.windowId !== CONTEXT.sourceWindow) await chrome.windows.update(tab.windowId, { focused: true });
    } else {
      if (CONTEXT.mode === 'window') await chrome.windows.update(CONTEXT.sourceWindow, { focused: true }).catch(() => {});
      await chrome.tabs.create({ url, windowId: CONTEXT.sourceWindow, active: true });
    }
  } catch {}
  finish('switch');
}

// ---- merge windows: pull every tab of other windows (`ids`) into this one, after the tabs it has, in their order.
// Pinned tabs stay pinned, and tab groups move as groups (chrome.tabGroups.move: moving tabs one by one to another
// window takes them out of their group). The emptied windows close by themselves; Undo makes them again.
async function mergeWindows(windowIds) {
  if (!windowIds.length) return;
  const undo = [];
  for (const id of windowIds) {
    let tabs = [];
    try { tabs = (await chrome.tabs.query({ windowId: id })).sort((firstTab, secondTab) => firstTab.index - secondTab.index); } catch { continue; }
    if (!tabs.length) continue;
    try {
      const record = undoRecord(tabs); // (before they move: their groups' names and colours)
      // In their order: each run of tabs outside a group in one move, each group as a whole.
      const moved = new Set();
      let run = [];
      const flush = async () => { if (run.length) await chrome.tabs.move(run, { windowId: CONTEXT.sourceWindow, index: -1 }); run = []; };
      for (const x of tabs) {
        if (!(x.groupId >= 0 && chrome.tabGroups)) { run.push(x.id); continue; }
        await flush();
        if (!moved.has(x.groupId)) { moved.add(x.groupId); await chrome.tabGroups.move(x.groupId, { windowId: CONTEXT.sourceWindow, index: -1 }); }
      }
      await flush();
      for (const x of tabs) if (x.pinned) await chrome.tabs.update(x.id, { pinned: true }).catch(() => {});
      undo.push(...record);
    } catch (error) { console.warn('[Windowful tabs] could not merge a window:', error && error.message); }
  }
  if (state.scope !== 'all') state.scope = 'all';
  await reload();
  if (undo.length) pushUndo(undo, 'merge');
  else toast(translate('errorMerge'));
}

// ---- windows: every normal window (the switcher shows the tabs of one, or of all: Settings), each by its name
// (windowLabel), how many tabs it has and the one it shows. Read when "Move to ▸" or the palette needs them, once per list
// of tabs (load() and closing tabs make a new one).
let windowChoicesMemo = { tabs: null, list: null, reading: null };
function windowChoices() {
  if (windowChoicesMemo.tabs === state.tabs && (windowChoicesMemo.list || windowChoicesMemo.reading)) return windowChoicesMemo.list ? Promise.resolve(windowChoicesMemo.list) : windowChoicesMemo.reading;
  const tabs = state.tabs;
  const reading = chrome.windows.getAll({ populate: true, windowTypes: ['normal'] }).catch(() => []).then((browserWindows) => {
    const list = browserWindows.filter((browserWindow) => !browserWindow.incognito).map((browserWindow) => {
      const own = (browserWindow.tabs || []).filter((tab) => !isOwnUrl(urlOf(tab)));
      const active = own.find((tab) => tab.active) || own[0];
      return { id: browserWindow.id, count: own.length, activeId: active ? active.id : null, activePage: active ? { url: urlOf(active), title: active.title || '' } : null };
    }).filter((choice) => choice.count > 0)
      .sort((first, second) => (second.id === CONTEXT.sourceWindow) - (first.id === CONTEXT.sourceWindow) || first.id - second.id);
    if (windowChoicesMemo.reading === reading) windowChoicesMemo = { tabs, list, reading: null };
    return list;
  });
  windowChoicesMemo = { tabs, list: null, reading };
  return reading;
}
// Show a window: the tab it shows, and the switcher closes.
async function goToWindow(windowId) {
  const choice = (await windowChoices()).find((x) => x.id === windowId);
  if (choice && choice.activeId !== null) return switchToTab({ id: choice.activeId, windowId });
  await chrome.windows.update(windowId, { focused: true });
  return finish('switch');
}
// The palette: "Go to window: …" for each other window. (Their ids last one browser session: not kept as recently run.)
function windowActions() {
  const list = windowChoicesMemo.tabs === state.tabs ? windowChoicesMemo.list : null;
  if (!list) {
    if (state.otherWindows.length) windowChoices().then(() => { if (state.palette && !state.done) renderPalette(); });
    return [];
  }
  return list.filter((choice) => choice.id !== CONTEXT.sourceWindow).map((choice) => ({
    id: 'window-' + choice.id, group: 'tabazing', icon: 'window', remembered: false, title: () => translate('paletteGoWindow', { window: windowLabel(choice.id) }), keywords: () => translate('paletteKeywordsWindow'),
    // (the tab it shows by the name it was given, if any, as everywhere: read when drawn, so a name given meanwhile shows)
    subtitle: () => [translate('tabs', { count: choice.count }), choice.activePage ? tabTitle(choice.activePage) || siteOf(choice.activePage.url) : ''].filter(Boolean).join(' · '), error: () => translate('actionFailed'), run: () => goToWindow(choice.id),
  }));
}
// A window's row in the list (for a menu or the rename card to open at), or null when the list doesn't show it.
const windowRow = (windowId) => elements.windows.querySelector(`[data-window-id="${windowId}"]`);
// A window's menu (its ⋯ in the window list, a right-click on it, Shift+F10 or the menu key on it).
function windowMenu(windowId, { anchor = null, at = null } = {}) {
  const row = windowRow(windowId);
  const rowButton = row && row.querySelector('[data-testid="window-item"]');
  if (!rowButton) return;
  if (at || !anchor) anchor = rowButton; // (a right-click opens it at the pointer; a key, below the window's button)
  const here = windowId === CONTEXT.sourceWindow;
  const items = menuGroups([
    !here && { icon: 'goto', label: translate('windowGoTo'), error: translate('actionFailed'), run: () => goToWindow(windowId) },
    { icon: 'brush', label: translate('windowRename'), run: () => windowNameEditor(windowId, row) },
    !here && { icon: 'merge', label: translate('mergeThis'), error: translate('errorMerge'), run: () => mergeWindows([windowId]) },
  ], [
    { icon: 'link', label: translate('menuCopy'), submenu: () => [
      { icon: 'link', label: translate('actionCopy'), error: translate('copyFailed'), run: () => copyWindowLinks(windowId, 'plain') },
      { icon: 'markdown', label: translate('actionCopyMarkdown'), error: translate('copyFailed'), run: () => copyWindowLinks(windowId, 'markdown') },
    ] },
    { icon: 'sort', label: translate('windowSort'), submenu: () => sortItems(windowId) },
  ], [
    !here && { icon: 'close', label: translate('windowClose'), danger: true, error: translate('actionFailed'), run: () => closeWindow(windowId) },
  ]);
  menu(anchor, items, { at, back: rowButton });
}
// "Sort its tabs ▸" (a window's menu): by site, by title, most recently used first; or each site's tabs in a group.
function sortItems(windowId) {
  return [
    { icon: 'globe', label: translate('sortBySite'), error: translate('errorMove'), run: () => sortWindowTabs(windowId, 'site') },
    { icon: 'sort', label: translate('sortByName'), error: translate('errorMove'), run: () => sortWindowTabs(windowId, 'title') },
    { icon: 'clock', label: translate('sortByRecent'), error: translate('errorMove'), run: () => sortWindowTabs(windowId, 'recent') },
    ...(chrome.tabs.group && chrome.tabGroups ? [null, { icon: 'plus', label: translate('groupSites'), error: translate('actionFailed'), run: () => groupWindowSites(windowId) }] : []),
  ];
}
// "Rename window…" (a window's menu, a double-click on it in the list, or the palette for this window): a small card with
// its name. Enter saves; an empty name gives it back its number.
function windowNameEditor(windowId, anchor = null) {
  closePops();
  const back = document.activeElement && document.activeElement !== document.body && !document.activeElement.closest('.menu') ? document.activeElement : elements.search;
  const popover = makeElement('form', 'popover window-popover', null, 'window-name-editor');
  popover.setAttribute('role', 'dialog');
  popover.setAttribute('aria-modal', 'true');
  popover.setAttribute('aria-labelledby', 'window-name-heading');
  const label = makeElement('label', '', translate('windowNameTitle'), 'window-name-title');
  label.id = 'window-name-heading';
  label.htmlFor = 'window-name-input';
  const input = makeElement('input', '', null, 'window-name-input');
  input.id = 'window-name-input';
  input.value = state.windowNames[windowId] || '';
  input.placeholder = defaultWindowLabel(windowId);
  input.maxLength = WINDOW_NAMES.NAME_MAX;
  input.autocomplete = 'off';
  input.spellcheck = false;
  const row = makeElement('div', 'row', null, 'window-name-buttons');
  const cancel = makeElement('button', 'button quiet', translate('cancel'), 'window-name-cancel');
  cancel.type = 'button';
  const ok = makeElement('button', 'button primary', translate('groupSave'), 'window-name-save');
  ok.type = 'submit';
  row.append(makeElement('span', 'grow', null, 'window-name-spacer'), cancel, ok);
  popover.append(label, input, makeElement('p', 'popover-fine-print', translate('windowNameNote'), 'window-name-note'), row);
  const outside = (event) => { if (!popover.contains(event.target)) popover.close(); };
  popover.close = (refocus = true) => {
    if (!popover.isConnected) return;
    popover.remove();
    document.removeEventListener('mousedown', outside, true);
    if (refocus) (back.isConnected && back.tabIndex >= 0 ? back : elements.search).focus({ preventScroll: true });
  };
  popover.addEventListener('click', (event) => event.stopPropagation());
  popover.addEventListener('keydown', (event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); popover.close(); } });
  cancel.addEventListener('click', (event) => { event.stopPropagation(); popover.close(); });
  popover.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!pointerAllowed()) return;
    popover.close();
    nameWindow(windowId, input.value).catch((error) => toast(translate('actionFailed'), error));
  });
  elements.app.append(popover);
  dropFrom(popover, (anchor && anchor.isConnected ? anchor : elements.search).getBoundingClientRect(), { alignLeft: !isRtl() }); // (from its start edge)
  setTimeout(() => { if (popover.isConnected) document.addEventListener('mousedown', outside, true); }, 0);
  input.focus({ preventScroll: true });
  input.select();
}
// Give a window its name (what it is recognized by when the browser starts again comes along: windowUrls), and show it.
async function nameWindow(windowId, name) {
  const tabs = await chrome.tabs.query({ windowId });
  state.windowNames = windowNamesOf(await setWindowName(windowId, name, windowUrls(tabs)));
  relabelWindows();
  const named = state.windowNames[windowId];
  toast(named ? translate('windowNamed', { name: named }) : translate('windowNameRemoved'));
}
// The window list, the cards' window tags and the menus by the names as they are now.
function relabelWindows() {
  state.windows = state.windows.map((windowEntry) => ({ ...windowEntry, label: windowLabel(windowEntry.id) }));
  if (!state.done) refresh();
}
// "Close window" (a window's menu): it closes; Undo brings it back as the browser keeps it (its tabs with their history,
// as Ctrl+Shift+T would), with its name.
async function closeWindow(windowId) {
  const label = windowLabel(windowId), name = state.windowNames[windowId] || '';
  const closedAt = Date.now();
  await chrome.windows.remove(windowId);
  await reload();
  toast(translate('windowClosed', { window: label }), null, { label: translate('undo') + (IS_MAC ? ' (⌘Z)' : ' (Ctrl+Z)'), run: () => reopenWindow(closedAt, name).catch((error) => toast(translate('errorUndo'), error)) });
}
async function reopenWindow(closedAt, name) {
  const sessions = await chrome.sessions.getRecentlyClosed({ maxResults: 25 }).catch(() => []);
  const session = sessions.find((x) => x.window && Math.abs(closedTime(x) - closedAt) <= UNDO_SESSION_MILLISECONDS);
  if (!session) return toast(translate('errorUndo'));
  asking = true; // the window comes back in front: that is not the user leaving
  try {
    const restored = await chrome.sessions.restore(session.window.sessionId);
    const restoredWindow = restored && restored.window;
    if (name && restoredWindow && Number.isInteger(restoredWindow.id)) state.windowNames = windowNamesOf(await setWindowName(restoredWindow.id, name, windowUrls(restoredWindow.tabs || [])));
  } finally { asking = false; }
  if (CONTEXT.mode === 'overlay') await chrome.windows.update(CONTEXT.sourceWindow, { focused: true }).catch(() => {}); else window.focus();
  await reload();
  toast(translate('windowReopened'));
}

// ---- the real tab strip: the tabs beside a tab closed at once (Undo: closeMany), tabs moved along their window or to
// another one, a window's tabs sorted or grouped by site. A window's tabs as they were before a move along it, a sort or
// a grouping (undoRecord of each) is what Undo puts back: restoreOrder.
const byIndex = (firstTab, secondTab) => firstTab.windowId - secondTab.windowId || firstTab.index - secondTab.index;
// A window's tabs in the tab strip's order, as the browser has them now.
const windowStrip = async (windowId) => (await chrome.tabs.query({ windowId })).sort(byIndex);
// What "Close other tabs / tabs to the right / to the left" closes in `tab`'s window: never a pinned tab, nor itself.
const tabsBeside = (tab, side) => state.tabs.filter((x) => x.windowId === tab.windowId && x.id !== tab.id && !x.pinned
  && (side === 'others' || (side === 'right' ? x.index > tab.index : x.index < tab.index))).sort(byIndex);
const closeBeside = (tab, side) => closeMany(tabsBeside(tab, side), { show: tab });

// Put a window's tabs in this order (`ids`; its tabs not among them keep their order after them), moving as little as it
// can: a tab group as one block (chrome.tabGroups.move), then its tabs in order within it; a run of other tabs in one move.
// Each move brings what belongs at the first place not in order yet from further along, so nothing lands between two
// tabs of a group (which would put it in that group) and each tab keeps its group.
async function arrangeWindow(windowId, ids) {
  const strip = await windowStrip(windowId);
  const byId = new Map(strip.map((x) => [x.id, x]));
  const order = strip.map((x) => x.id); // the window as it is, kept up to date move by move
  const put = (moved, at) => { const rest = order.filter((id) => !moved.includes(id)); rest.splice(at, 0, ...moved); order.splice(0, order.length, ...rest); };
  const named = ids.filter((id) => byId.has(id));
  const units = [], placed = new Set();
  for (const id of [...named, ...order]) {
    if (placed.has(id)) continue;
    const groupId = byId.get(id).groupId;
    const tabIds = groupId >= 0 ? [...new Set([...named, ...order].filter((x) => byId.get(x).groupId === groupId))] : [id];
    tabIds.forEach((x) => placed.add(x));
    units.push({ groupId, pinned: !!byId.get(id).pinned, ids: tabIds });
  }
  let at = 0;
  for (let i = 0; i < units.length;) {
    const unit = units[i];
    if (unit.groupId >= 0 && chrome.tabGroups) {
      const block = order.filter((id) => unit.ids.includes(id));
      if (order[at] !== block[0]) { await chrome.tabGroups.move(unit.groupId, { index: at }); put(block, at); }
      for (const [j, id] of unit.ids.entries()) if (order[at + j] !== id) { await chrome.tabs.move(id, { index: at + j }); put([id], at + j); }
      at += unit.ids.length;
      i++;
      continue;
    }
    // A run of tabs outside groups (pinned ones and the others apart): those in place already stay, the rest in one move.
    const run = [];
    while (i < units.length && !(units[i].groupId >= 0 && chrome.tabGroups) && units[i].pinned === unit.pinned) run.push(units[i++].ids[0]);
    while (run.length && order[at] === run[0]) { run.shift(); at++; }
    if (run.length) { await chrome.tabs.move(run, { windowId, index: at }); put(run, at); }
    at += run.length;
  }
}
// The undo of moving tabs along their windows, sorting them, grouping them by site: each window's tabs back in the groups
// they were in (or none) and in their order (`records`: undoRecord of all its tabs, before). Resolves to old group id ->
// its id now (regroup).
async function restoreOrder(records) {
  const groups = new Map();
  const byWindow = new Map();
  for (const x of records) { if (!byWindow.has(x.windowId)) byWindow.set(x.windowId, []); byWindow.get(x.windowId).push(x); }
  for (const [windowId, list] of byWindow) {
    const now = new Map((await windowStrip(windowId)).map((x) => [x.id, x]));
    const present = list.filter((x) => now.has(x.id)).sort((first, second) => first.index - second.index);
    const strays = present.filter((x) => !x.group && now.get(x.id).groupId >= 0).map((x) => x.id); // in a group now, and weren't
    if (strays.length && chrome.tabs.ungroup) await chrome.tabs.ungroup(strays);
    (await regroup(present.map((x) => ({ x, tab: { id: x.id } })))).forEach((id, old) => groups.set(old, id));
    await arrangeWindow(windowId, present.map((x) => x.id));
  }
  return groups;
}

// Moves along the tab strip (Alt+Shift+arrows, Home, End) are made one after another, each from what the browser says
// then (a held key repeats them); the switcher reads the tabs again once the last one is done. A run of them on the same
// card, close together, is one Undo: back to where it began.
const NUDGE_RUN_MILLISECONDS = 8000;
let stripMoves = Promise.resolve(), stripMovesWaiting = 0;
function queueStripMove(task) {
  stripMovesWaiting++;
  stripMoves = stripMoves.then(task).catch((error) => toast(translate('errorMove'), error)).finally(() => {
    stripMovesWaiting--;
    if (!stripMovesWaiting && !state.done) return reload();
  });
  return stripMoves;
}
// Alt+Shift+← / → (one place, `where` 1 or -1 along the strip) and Alt+Shift+Home / End ('start' / 'end') on the
// selected card: its tab, or its group as one block.
function nudgeEntry(entry, where) {
  if (!entry || (entry.kind !== 'tab' && entry.kind !== 'group')) return;
  stopHolding();
  return queueStripMove(async () => {
    if (state.done) return;
    const windowId = entry.kind === 'tab' ? (await chrome.tabs.get(entry.tab.id)).windowId : (await chrome.tabGroups.get(entry.group.id)).windowId;
    const strip = await windowStrip(windowId);
    const said = entry.kind === 'tab' ? (where === 'start' || where === 'end' ? await tabToEdge(entry.tab.id, strip, where) : await stepTab(entry.tab.id, strip, where))
      : await stepGroup(entry.group, strip, where);
    if (!said) return toast(translate('tabMoveEdge', { where: where === 'start' || where < 0 ? 'start' : 'end' }));
    const last = state.undo[state.undo.length - 1];
    if (last && last.kind === 'order' && last.nudged === entry.key && Date.now() - last.at < NUDGE_RUN_MILLISECONDS) { last.at = Date.now(); return undoToast(said); } // (the same run: its Undo goes back to its start)
    pushUndo(undoRecord(strip), 'order', said, entry.kind === 'tab' ? 1 : entry.tabs.length);
    state.undo[state.undo.length - 1].nudged = entry.key;
  });
}
// One place along: past the tab beside it, or past the whole tab group beside it (a group is one place, as its tile is one
// card: a tab never ends up in a group by moving); a tab in a group moves within it, and at its edge first leaves it,
// staying where it is (as the browser's own Ctrl+Shift+PgUp / PgDn does). Never past the pinned tabs' edge. Resolves to
// what the note says, or null when it can't go further.
async function stepTab(tabId, strip, direction) {
  const at = strip.findIndex((x) => x.id === tabId);
  const tab = strip[at], next = strip[at + direction];
  if (!tab || !next || next.pinned !== tab.pinned) return null;
  const groupId = tab.groupId >= 0 ? tab.groupId : -1, nextGroupId = next.groupId >= 0 ? next.groupId : -1;
  if (groupId !== nextGroupId && groupId >= 0) {
    const group = chrome.tabGroups ? await chrome.tabGroups.get(groupId).catch(() => null) : null;
    await chrome.tabs.ungroup(tabId);
    return translate('tabLeftGroup', { name: groupName(group) });
  }
  if (groupId !== nextGroupId) {
    const members = strip.filter((x) => x.groupId === nextGroupId);
    await chrome.tabs.move(tabId, { index: (direction > 0 ? members[members.length - 1] : members[0]).index });
  } else await chrome.tabs.move(tabId, { index: tab.index + direction });
  return translate('tabMovedPlace', { place: (await chrome.tabs.get(tabId)).index + 1, count: strip.length });
}
// A group's tile: the whole group past the tab, or the group, beside it.
async function stepGroup(group, strip, where) {
  const members = strip.filter((x) => x.groupId === group.id);
  if (!members.length) return null;
  const first = members[0].index, last = members[members.length - 1].index;
  const pinnedCount = strip.filter((x) => x.pinned).length;
  let index;
  if (where === 'start' || where === 'end') {
    index = where === 'start' ? pinnedCount : strip.length - members.length;
    if (index === first) return null;
  } else {
    const next = strip[where < 0 ? first - 1 : last + 1];
    if (!next || next.pinned) return null;
    const unit = next.groupId >= 0 ? strip.filter((x) => x.groupId === next.groupId) : [next];
    index = where < 0 ? unit[0].index : first + unit.length;
  }
  await chrome.tabGroups.move(group.id, { index: where === 'end' ? -1 : index });
  return translate('groupMoved', { name: groupName(group) });
}
// A tab to the start or the end of its window (of its pinned tabs, if it is pinned).
async function tabToEdge(tabId, strip, where) {
  const { moved } = await moveTabsAlong(strip.filter((x) => x.id === tabId), where, strip);
  return moved ? translate('tabMovedPlace', { place: (await chrome.tabs.get(tabId)).index + 1, count: strip.length }) : null;
}
// Tabs to the start or the end of their windows, in their order (pinned ones to the start or end of the pinned tabs).
// `strip`: their window's tabs, when it is read already. Resolves to { undo (every tab of each window it changed, before),
// moved (how many tabs) }.
async function moveTabsAlong(tabs, where, strip = null) {
  const byWindow = new Map();
  for (const tab of tabs) { if (!byWindow.has(tab.windowId)) byWindow.set(tab.windowId, new Set()); byWindow.get(tab.windowId).add(tab.id); }
  const undo = [];
  let moved = 0;
  for (const [windowId, ids] of byWindow) {
    const windowTabs = strip && strip[0] && strip[0].windowId === windowId ? strip : await windowStrip(windowId);
    const pinnedCount = windowTabs.filter((x) => x.pinned).length;
    const chosen = windowTabs.filter((x) => ids.has(x.id));
    const pinned = chosen.filter((x) => x.pinned), loose = chosen.filter((x) => !x.pinned);
    // Each in turn to the edge: to the start the last first, to the end the first first, so they keep their order.
    const plan = where === 'start' ? [...pinned.reverse().map((x) => [x.id, 0]), ...loose.reverse().map((x) => [x.id, pinnedCount])]
      : [...pinned.map((x) => [x.id, pinnedCount - 1]), ...loose.map((x) => [x.id, windowTabs.length - 1])];
    const order = windowTabs.map((x) => x.id);
    for (const [id, index] of plan) { order.splice(order.indexOf(id), 1); order.splice(index, 0, id); }
    if (order.every((id, i) => id === windowTabs[i].id)) continue; // there already
    undo.push(...undoRecord(windowTabs));
    for (const [id, index] of plan) await chrome.tabs.move(id, { index });
    moved += chosen.length;
  }
  return { undo, moved };
}
// "Start of the window" / "End of the window" (Move to ▸), with Undo.
async function moveTabsToEdge(tabs, where) {
  const { undo, moved } = await moveTabsAlong(tabs, where);
  if (!moved) return toast(translate('tabMoveEdge', { where }));
  state.picked.clear();
  await reload();
  pushUndo(undo, 'order', where === 'start' ? translate('tabsMovedStart', { count: moved }) : translate('tabsMovedEnd', { count: moved }), moved);
}
// "Split the window here" (Move to ▸): this tab and the ones after it to a new window (Undo puts them back).
async function splitWindow(tab) {
  const strip = await windowStrip(tab.windowId);
  const at = strip.findIndex((x) => x.id === tab.id);
  if (at <= 0) return;
  return moveToNewWindow(strip.slice(at));
}
// "Move to ▸" (a card's menu, the ticked tabs' More): another window, by its name; a new window; the start or the end of
// their window; for one tab, "Split the window here"; a tab group of their window ("Tab group ▸"). `keyed`: the menu of the
// selected card, whose tab Alt+Shift+Home / End move too (they show).
async function moveItems(tabs, anchor, { keyed = false } = {}) {
  tabs = tabs.slice().sort(byIndex);
  if (!tabs.length) return NONE;
  const windows = await windowChoices();
  const windowIds = new Set(tabs.map((x) => x.windowId));
  const oneWindow = windowIds.size === 1 ? tabs[0].windowId : null;
  const places = [];
  if (oneWindow !== null) {
    const strip = state.tabs.filter((x) => x.windowId === oneWindow).sort(byIndex);
    const loose = strip.filter((x) => !x.pinned), [only] = tabs.length === 1 ? tabs : [];
    const first = only && (only.pinned ? strip[0] : loose[0]), last = only && (only.pinned ? strip.filter((x) => x.pinned).at(-1) : loose.at(-1));
    if (!only || first !== only) places.push({ icon: 'previous', label: translate('moveStart'), hint: keyed ? 'Alt+Shift+Home' : undefined, error: translate('errorMove'), run: () => moveTabsToEdge(tabs, 'start') });
    if (!only || last !== only) places.push({ icon: 'next', label: translate('moveEnd'), hint: keyed ? 'Alt+Shift+End' : undefined, error: translate('errorMove'), run: () => moveTabsToEdge(tabs, 'end') });
    if (only && !only.pinned && loose[0] !== only) places.push({ icon: 'duplicate', label: translate('moveSplit'), error: translate('errorMove'), run: () => splitWindow(only) });
  }
  return menuGroups([
    ...windows.filter((choice) => choice.id !== oneWindow).map((choice) => ({
      icon: 'window', label: translate('windowChoice', { window: windowLabel(choice.id), count: choice.count }), error: translate('errorMove'), run: () => moveToWindow({ ids: tabs.map((x) => x.id) }, choice.id),
    })),
    { icon: 'plus', label: translate('paletteNewWindow'), error: translate('errorMove'), run: () => moveToNewWindow(tabs) },
  ], places, [
    !!chrome.tabs.group && { icon: 'tab', label: translate('moveToGroup'), submenu: () => groupItems(tabs, anchor) },
  ]);
}

// "Sort this window's tabs" (the palette; a window's menu): by site (its host, then its project), by title, or most
// recently used first; tabs alike keep their order. Pinned tabs stay first as they are; each tab group stays one block,
// its tabs sorted within it, the groups first in their order, then the other tabs. Undo puts them back.
function sortedStrip(strip, by) {
  const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
  const rank = by === 'recent' ? new Map(state.tabs.map((x, i) => [x.id, i])) : null; // state.tabs: most recently used first
  const keys = by === 'recent' ? null : new Map(strip.map((x) => [x.id, by === 'site' ? [siteOf(urlOf(x)), siteScope(urlOf(x)).name] : [x.title || siteOf(urlOf(x))]])); // (each worked out once)
  const compare = rank ? (first, second) => (rank.get(first.id) ?? Number.MAX_SAFE_INTEGER) - (rank.get(second.id) ?? Number.MAX_SAFE_INTEGER) || first.index - second.index
    : (first, second) => keys.get(first.id).reduce((result, key, i) => result || collator.compare(key, keys.get(second.id)[i]), 0) || first.index - second.index;
  const groups = new Map();
  for (const x of strip) if (!x.pinned && x.groupId >= 0) { if (!groups.has(x.groupId)) groups.set(x.groupId, []); groups.get(x.groupId).push(x); }
  return [...strip.filter((x) => x.pinned), ...[...groups.values()].flatMap((list) => list.sort(compare)), ...strip.filter((x) => !x.pinned && !(x.groupId >= 0)).sort(compare)].map((x) => x.id);
}
async function sortWindowTabs(windowId, by) {
  const strip = await windowStrip(windowId);
  const ids = sortedStrip(strip, by);
  const moved = ids.filter((id, i) => strip[i].id !== id).length;
  if (!moved) return toast(translate('windowSortedAlready'));
  const undo = undoRecord(strip);
  await arrangeWindow(windowId, ids);
  await reload();
  pushUndo(undo, 'order', translate('windowSorted', { by }), moved);
}
// "Put each site's tabs in a tab group" (the palette, a window's sort menu): the tabs of each site or project (utils/sites.js)
// that two or more of the window's tabs outside groups (and not pinned) are on, in a group named after it (a group of
// that name there takes them), in colours its groups don't use yet. Undo takes them out again, back where they were.
function siteClusters(tabs) {
  const clusters = new Map();
  for (const tab of tabs) {
    if (tab.pinned || tab.groupId >= 0 || !isWeb(tab)) continue;
    const scope = siteScope(urlOf(tab));
    if (!clusters.has(scope.key)) clusters.set(scope.key, { name: scope.name, tabs: [] });
    clusters.get(scope.key).tabs.push(tab);
  }
  return [...clusters.values()].filter((cluster) => cluster.tabs.length > 1);
}
// (For the palette's list, worked out once per list of tabs.)
let clustersMemo = { tabs: null, clusters: [] };
const sourceClusters = () => {
  if (clustersMemo.tabs !== state.tabs) clustersMemo = { tabs: state.tabs, clusters: siteClusters(state.tabs.filter((x) => x.windowId === CONTEXT.sourceWindow).sort(byIndex)) };
  return clustersMemo.clusters;
};
async function groupWindowSites(windowId) {
  const strip = await windowStrip(windowId);
  const clusters = siteClusters(strip);
  if (!clusters.length) return toast(translate('groupSitesNone'));
  const undo = undoRecord(strip);
  const existing = await chrome.tabGroups.query({ windowId }).catch(() => []);
  const used = new Set(existing.map((group) => group.color));
  const colors = GROUP_COLORS.filter((color) => color !== 'grey').sort((first, second) => used.has(first) - used.has(second)); // (stable: the unused first)
  let made = 0, count = 0;
  for (const cluster of clusters) {
    const tabIds = cluster.tabs.map((x) => x.id), title = cluster.name.slice(0, 80);
    const same = existing.find((group) => group.title === title);
    if (same) await chrome.tabs.group({ tabIds, groupId: same.id });
    else await chrome.tabGroups.update(await chrome.tabs.group({ tabIds, createProperties: { windowId } }), { title, color: colors[made++ % colors.length] });
    count += tabIds.length;
  }
  await reload();
  pushUndo(undo, 'order', translate('groupSitesDone', { count: clusters.length }), count);
}

// ---- copy many links: a window's tabs (the palette, a window's menu), or every window's (one window after another, a blank
// line between them), in the tab strip's order.
const linkTabs = (tabs) => tabs.filter((x) => !isOwnUrl(urlOf(x)));
async function copyWindowLinks(windowId, format) {
  return copyLinks(linkTabs(await windowStrip(windowId)), format);
}
async function copyAllLinks() {
  const tabs = linkTabs((await chrome.tabs.query({ windowType: 'normal' })).sort((first, second) => (second.windowId === CONTEXT.sourceWindow) - (first.windowId === CONTEXT.sourceWindow) || byIndex(first, second)));
  const text = tabs.map((x, i) => (i && x.windowId !== tabs[i - 1].windowId ? '\n' : '') + urlOf(x)).join('\n');
  toast((await copyText(text)) ? translate('copiedCount', { count: tabs.length }) : translate('copyFailed'));
}

// ---- snooze: close tabs now and have the background reopen them later (chrome.alarms).
// The times (utils/snooze.js: the same as the browser's right-click menu on a page offers), each with when it is.
function snoozeChoices(now = new Date()) {
  const times = snoozeTimes(now);
  const out = [
    { label: translate('snoozeOneHour'), at: times.hour },
    { label: translate('snoozeThreeHours'), at: times.threeHours },
  ];
  if (!times.lateForEvening) out.push({ label: translate('snoozeEvening'), at: times.evening });
  out.push({ label: translate('snoozeTomorrow'), at: times.tomorrow });
  if (times.lateForEvening) out.push({ label: translate('snoozeTomorrowEvening'), at: times.tomorrowEvening }); // too late for this evening
  out.push({ label: translate('snoozeWeek'), at: times.week }); // next Monday
  return out.map((choice) => ({ ...choice, label: choice.label + ' · ' + whenLabel(choice.at) }));
}
// The times to snooze until, then "Pick a time…" (a small card at `anchor`). `run(at)`: what snoozing does (a recently closed
// tab: snoozeClosed); else the tabs close until then.
function snoozeItems(tabs, anchor, run = (at) => snoozeTabs(tabs, at)) {
  return [
    ...snoozeChoices().map((choice) => ({ label: choice.label, error: translate('errorSnooze'), run: () => run(choice.at) })),
    null,
    { label: translate('snoozePick'), run: () => snoozePicker(tabs, anchor, run) },
  ];
}
// As a menu of its own (a card's clock button, a drop on Snoozed). `options`: menu()'s (`at`: at the pointer, for a drop).
function snoozeMenu(tabs, anchor, run, options = {}) {
  menu(anchor, snoozeItems(tabs, anchor, run), options);
}
// "Pick a time…": a small card with a date and time box, below `anchor`. Only a time still to come is taken.
// Like the other cards it has the focus and Tab until it closes (Esc, a press outside, Cancel), and gives the
// focus back to what had it.
const localInput = (milliseconds) => { const date = new Date(milliseconds); date.setMinutes(date.getMinutes() - date.getTimezoneOffset()); return date.toISOString().slice(0, 16); };
function snoozePicker(tabs, anchor, run = (at) => snoozeTabs(tabs, at)) {
  closePops();
  const back = document.activeElement && document.activeElement !== document.body ? document.activeElement : elements.search;
  const popover = makeElement('form', 'popover snooze-popover', null, 'snooze-picker');
  popover.setAttribute('role', 'dialog');
  popover.setAttribute('aria-modal', 'true');
  popover.setAttribute('aria-labelledby', 'snooze-pick-heading');
  const title = makeElement('label', '', translate('snoozePickTitle'), 'snooze-picker-label');
  title.id = 'snooze-pick-heading';
  title.htmlFor = 'snooze-at';
  const input = makeElement('input', '', null, 'snooze-picker-input');
  input.type = 'datetime-local';
  input.id = 'snooze-at';
  input.required = true;
  const soon = Date.now() + 3600e3;
  input.min = localInput(Date.now());
  input.value = localInput(soon - (soon % 900e3) + 900e3); // an hour or so from now, on a quarter hour
  const errorElement = makeElement('p', 'popover-fine-print popover-error', null, 'snooze-picker-error');
  errorElement.setAttribute('role', 'alert');
  errorElement.hidden = true;
  const row = makeElement('div', 'row', null, 'snooze-picker-buttons');
  const cancel = makeElement('button', 'button quiet', translate('cancel'), 'snooze-picker-cancel');
  cancel.type = 'button';
  const ok = makeElement('button', 'button primary', translate('snoozeDo'), 'snooze-picker-ok');
  ok.type = 'submit';
  row.append(makeElement('span', 'grow', null, 'snooze-picker-spacer'), cancel, ok);
  popover.append(title, input, errorElement, row);
  const outside = (event) => { if (!popover.contains(event.target)) popover.close(); };
  popover.close = (refocus = true) => {
    if (!popover.isConnected) return;
    popover.remove();
    document.removeEventListener('mousedown', outside, true);
    if (refocus) (back.isConnected && back.tabIndex >= 0 ? back : elements.search).focus({ preventScroll: true });
  };
  popover.addEventListener('click', (event) => event.stopPropagation());
  popover.addEventListener('keydown', (event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); popover.close(); } });
  cancel.addEventListener('click', (event) => { event.stopPropagation(); popover.close(); });
  popover.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!pointerAllowed()) return;
    const at = input.value ? new Date(input.value).getTime() : NaN;
    if (!(at > Date.now())) { errorElement.textContent = translate('snoozePast'); errorElement.hidden = false; input.focus(); return; }
    popover.close();
    Promise.resolve(run(at)).catch((x) => toast(translate('errorSnooze'), x));
  });
  elements.app.append(popover);
  dropFrom(popover, (anchor && anchor.isConnected ? anchor : elements.search).getBoundingClientRect());
  setTimeout(() => { if (popover.isConnected) document.addEventListener('mousedown', outside, true); }, 0);
  input.focus({ preventScroll: true });
}
async function snoozeTabs(tabs, at) {
  const now = Date.now();
  const items = tabs.filter((x) => isWorthReopening(urlOf(x))).map((x, i) => ({ id: `${x.id}-${now}-${i}`, url: urlOf(x), title: x.title || '', at, windowId: x.windowId, pinned: !!x.pinned, t: now, group: groupFor(x), tab: x })); // (it wakes in its group)
  if (items.length) state.snoozed = await addSnoozed(items.map(({ tab, ...item }) => item));
  // Only the tabs kept in the list close (one whose address is too long to keep, for one, stays open).
  const kept = new Set(state.snoozed.map((x) => x.id));
  const snoozedItems = items.filter((x) => kept.has(x.id));
  if (!snoozedItems.length) return toast(translate('snoozeCant'));
  const snoozedTabs = snoozedItems.map((x) => x.tab);
  const undo = undoRecord(snoozedTabs);
  const tabIds = snoozedTabs.map((x) => x.id);
  const includesOwnTab = CONTEXT.mode === 'overlay' && tabIds.includes(CONTEXT.sourceTab); // closing the tab we sit on closes us: do it last
  await chrome.tabs.remove(tabIds.filter((id) => !includesOwnTab || id !== CONTEXT.sourceTab)).catch(() => {});
  if (includesOwnTab) return chrome.tabs.remove(CONTEXT.sourceTab);
  const closedAt = Date.now();
  forgetTabs(tabIds); // (drawn again once)
  toast(translate('snoozedCount', { count: snoozedItems.length, time: whenLabel(at) }), null, { label: translate('undo'), run: () => unsnooze(snoozedItems, undo, closedAt) });
}
// Undo a snooze: forget it and reopen the tabs as a closing's Undo does (reopenAt: in their places and groups, with
// their history).
async function unsnooze(items, group, closedAt) {
  state.snoozed = await removeSnoozed(items.map((x) => x.id)).catch(() => state.snoozed);
  await reopenAt(group, closedAt);
  toast(translate('reopenedCount', { count: items.length }));
  await reload();
}

// ---- more for a recently closed tab (its menu): reopen it elsewhere, snooze or archive it, take it off the list.
// Reopen in a new window of its own. Chrome's restore can't choose the window: the page opens afresh there.
async function reopenInWindow(closedEntry) {
  await chrome.windows.create({ url: closedEntry.url, focused: true });
  finish('restore');
}
// Reopen behind Windowful tabs, which stays: the tab joins the open ones, and the entry leaves the list.
async function reopenBehind(closedEntry) {
  await reopenPage(closedEntry, { active: false });
  await hideClosed({ [closedKey(closedEntry)]: closedEntry.timestamp || Date.now() }).catch(() => {}); // Chrome's own entry would stay
  toast(translate('reopenedCount', { count: 1 }));
  await reload();
}
// Snooze it: it opens again at `at`, as a snoozed tab does (and shows under Snoozed meanwhile, not here).
async function snoozeClosed(closedEntry, at) {
  const now = Date.now();
  const item = { id: `c${hashOf(closedEntry.url)}-${now}`, url: closedEntry.url, title: closedEntry.title || '', at, windowId: CONTEXT.sourceWindow, pinned: false, t: now, group: closedEntry.group || null };
  state.snoozed = await addSnoozed([item]);
  await afterClosedChange();
  toast(translate('snoozedCount', { count: 1, time: whenLabel(at) }), null, { label: translate('undo'), run: async () => { state.snoozed = await removeSnoozed([item.id]).catch(() => state.snoozed); await afterClosedChange(); } });
}
// Archive it (the "Tabs Archive" bookmarks folder): it is listed there from now on, not here.
async function archiveClosed(closedEntry) {
  if (!chrome.bookmarks) return toast(translate('dropdownNoMarks'));
  const added = await addArchived([{ url: closedEntry.url, title: closedEntry.title || '' }]);
  await afterClosedChange();
  toast(translate('archivedCount', { count: added.length }), null, { label: translate('undo'), run: async () => { await removeArchived(added.map((x) => x.id)); await afterClosedChange(); } });
}
// Take it off the list (its ⋯, or Del). Undo puts it back.
async function forgetClosed(entry) {
  const closedEntry = entry.item;
  const i = state.entries.indexOf(entry);
  const next = [state.entries[i + 1], state.entries[i - 1]].find((candidate) => candidate && candidate !== entry);
  const keys = { [closedKey(closedEntry)]: closedEntry.timestamp || Date.now() };
  state.closedHidden = await hideClosed(keys);
  await afterClosedChange(next && next.key);
  toast(translate('closedRemoved'), null, { label: translate('undo'), run: async () => { state.closedHidden = await hideClosed(keys, true); await afterClosedChange(); } });
}
// "Recently closed", the archive and Snoozed read again, then drawn.
async function afterClosedChange(keepKey) {
  await Promise.all([loadArchived().catch(() => {}), loadSnoozePreviews()]);
  await loadClosed();
  if (!state.done) refresh(keepKey ? { keepKey } : {});
}
// A group's tabs out of it (they stay open, where they are).
async function ungroup(entry) {
  await chrome.tabs.ungroup(entry.tabs.map((x) => x.id));
  toast(translate('groupUngrouped', { name: groupName(entry.group) }));
  await reload();
}

// ---- what can be done to tab groups (a tab's menu, the ticked tabs' More, a tile's menu, the palette)
// The group the tab Windowful tabs was opened over is in, or null.
const sourceGroup = () => { const tab = sourceTab(); return tab && tab.groupId >= 0 ? state.groups.get(tab.groupId) || null : null; };
// A group as a tile's entry has it ({ group, tabs }), for what takes one.
const groupEntry = (group) => ({ kind: 'group', key: 'g' + group.id, group, tabs: state.tabs.filter((x) => x.groupId === group.id) });
// Into a tab group ("Move to ▸ Tab group ▸", the palette): the groups of the tabs' window (those they aren't all in already),
// each by its colour and name; "New group…"; then, for tabs in groups, out of them.
function groupItems(tabs, anchor) {
  const windowId = tabs[0].windowId;
  const there = [...state.groups.values()].filter((group) => group.windowId === windowId && !tabs.every((x) => x.groupId === group.id));
  const grouped = tabs.filter((x) => x.groupId >= 0 && state.groups.has(x.groupId));
  return menuGroups(
    there.map((group) => ({ dot: groupColor(group), label: groupName(group), error: translate('actionFailed'), run: () => addToGroup(tabs.map((x) => x.id), group) })),
    [{ icon: 'plus', label: translate('groupNew'), run: () => newGroup(tabs, anchor) }],
    [grouped.length > 0 && { icon: 'tab', label: translate('groupRemoveFrom'), error: translate('actionFailed'), run: () => ungroupTabs(grouped) }],
  );
}
function groupMenu(tabs, anchor) {
  if (tabs.length && chrome.tabs.group) menu(anchor, groupItems(tabs, anchor));
}
// A colour the window's groups don't use yet (Chrome does the same for a new group).
function nextColor(windowId) {
  const used = new Set([...state.groups.values()].filter((group) => group.windowId === windowId).map((group) => group.color));
  return GROUP_COLORS.find((color) => color !== 'grey' && !used.has(color)) || 'blue';
}
// "New group…": its name and colour first, then the tabs go into it (into the first one's window).
function newGroup(tabs, anchor) {
  const windowId = tabs[0].windowId;
  groupEditor(anchor, { title: '', color: nextColor(windowId), heading: translate('groupNewTitle') }, async ({ title, color }) => {
    const id = await chrome.tabs.group({ tabIds: tabs.map((x) => x.id), createProperties: { windowId } });
    await chrome.tabGroups.update(id, { title, color });
    state.picked.clear();
    toast(translate('groupAddedCount', { count: tabs.length, name: title || translate('groupUnnamed', { color }) }));
    await reload();
  });
}
// "Name and colour…" on a tile.
function editGroup(group, anchor) {
  groupEditor(anchor, { title: group.title || '', color: groupColor(group), heading: translate('groupEditTitle') }, async (values) => {
    await chrome.tabGroups.update(group.id, values);
    await reload();
  });
}
// A small card for a group's name and colour, below `anchor`, like the snooze time picker: a name box and Chrome's
// nine colours, then Save (Enter) or Cancel (Esc). `save({ title, color })` does the rest.
function groupEditor(anchor, { title, color, heading }, save) {
  closePops();
  const back = document.activeElement && document.activeElement !== document.body ? document.activeElement : elements.search;
  const popover = makeElement('form', 'popover group-popover', null, 'group-editor');
  popover.setAttribute('role', 'dialog');
  popover.setAttribute('aria-modal', 'true');
  popover.setAttribute('aria-labelledby', 'group-editor-heading');
  const label = makeElement('label', '', heading, 'group-editor-title');
  label.id = 'group-editor-heading';
  label.htmlFor = 'group-editor-name';
  const input = makeElement('input', '', null, 'group-editor-name');
  input.id = 'group-editor-name';
  input.value = title;
  input.placeholder = translate('groupNamePlaceholder');
  input.maxLength = 200;
  input.autocomplete = 'off';
  let chosen = GROUP_COLORS.includes(color) ? color : 'blue';
  const colors = makeElement('div', 'group-colors', null, 'group-editor-colors');
  colors.setAttribute('role', 'radiogroup');
  colors.setAttribute('aria-label', translate('groupColorLabel'));
  const paint = () => colors.querySelectorAll('.group-swatch').forEach((swatch) => swatch.setAttribute('aria-checked', String(swatch.dataset.groupColor === chosen)));
  for (const swatchColor of GROUP_COLORS) {
    const swatch = makeElement('button', 'group-swatch', null, 'group-editor-color');
    swatch.type = 'button';
    swatch.dataset.groupColor = swatchColor;
    swatch.setAttribute('role', 'radio');
    swatch.setAttribute('aria-label', translate('groupColorName', { color: swatchColor }));
    swatch.title = translate('groupColorName', { color: swatchColor });
    swatch.addEventListener('click', (event) => { event.stopPropagation(); chosen = swatchColor; paint(); });
    colors.append(swatch);
  }
  paint();
  const row = makeElement('div', 'row', null, 'group-editor-buttons');
  const cancel = makeElement('button', 'button quiet', translate('cancel'), 'group-editor-cancel');
  cancel.type = 'button';
  const ok = makeElement('button', 'button primary', translate('groupSave'), 'group-editor-save');
  ok.type = 'submit';
  row.append(makeElement('span', 'grow', null, 'group-editor-spacer'), cancel, ok);
  popover.append(label, input, colors, row);
  const outside = (event) => { if (!popover.contains(event.target)) popover.close(); };
  popover.close = (refocus = true) => {
    if (!popover.isConnected) return;
    popover.remove();
    document.removeEventListener('mousedown', outside, true);
    if (refocus) (back.isConnected && back.tabIndex >= 0 ? back : elements.search).focus({ preventScroll: true });
  };
  popover.addEventListener('click', (event) => event.stopPropagation());
  popover.addEventListener('keydown', (event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); popover.close(); } });
  cancel.addEventListener('click', (event) => { event.stopPropagation(); popover.close(); });
  popover.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!pointerAllowed()) return;
    popover.close();
    Promise.resolve(save({ title: input.value.trim(), color: chosen })).catch((x) => toast(translate('actionFailed'), x));
  });
  elements.app.append(popover);
  dropFrom(popover, (anchor && anchor.isConnected ? anchor : elements.search).getBoundingClientRect());
  setTimeout(() => { if (popover.isConnected) document.addEventListener('mousedown', outside, true); }, 0);
  input.focus({ preventScroll: true });
  input.select();
}
// "Remove from group": the tabs stay open, where they are.
async function ungroupTabs(tabs) {
  await chrome.tabs.ungroup(tabs.map((x) => x.id));
  toast(translate('groupRemovedCount', { count: tabs.length }));
  await reload();
}
// A tile's "Move to ▸ New window": the whole group, as a group (Undo puts its tabs back, in it). With the tab Windowful tabs is
// drawn over among them, Windowful tabs goes along and closes.
async function groupToWindow(entry) {
  const undo = undoRecord(entry.tabs);
  const includesOwnTab = CONTEXT.mode === 'overlay' && entry.tabs.some((x) => x.id === CONTEXT.sourceTab);
  asking = true; // the new window may take the focus for a moment
  try {
    const newWindow = await chrome.windows.create({ focused: includesOwnTab });
    const blank = (newWindow.tabs || [])[0]; // (a window comes with a New Tab)
    await chrome.tabGroups.move(entry.group.id, { windowId: newWindow.id, index: -1 });
    if (blank) await chrome.tabs.remove(blank.id).catch(() => {});
  } finally { asking = false; }
  if (includesOwnTab) return finish('switch');
  window.focus();
  await reload();
  pushUndo(undo, 'move');
}
// Collapse or expand the group in Chrome's tab strip.
async function collapseGroup(group) {
  await chrome.tabGroups.update(group.id, { collapsed: !group.collapsed });
  await reload();
}
// Space or Shift+click on a tile: its tabs' pictures big (up to eight), each with its title. Enter opens the group,
// ← / → the cards beside it, Esc or the × closes it.
function openBigGroup(entry) {
  closePops();
  closeBig();
  hideTip();
  bigEntry = entry;
  const group = entry.group, name = groupName(group);
  const back = makeElement('div', 'big-backdrop', null, 'big-preview');
  back.setAttribute('role', 'dialog');
  back.setAttribute('aria-modal', 'true');
  back.setAttribute('aria-label', translate('bigTitle', { title: name }));
  const box = makeElement('div', 'big-box big-group', null, 'big-preview-box');
  box.dataset.groupColor = groupColor(group);
  const head = makeElement('div', 'big-head', null, 'big-preview-header');
  head.append(makeElement('span', 'group-dot', null, 'big-preview-group-dot'), makeElement('span', 'title', name, 'big-preview-title'), makeElement('span', 'host', translate('tabs', { count: entry.tabs.length }), 'big-preview-host'));
  const x = makeElement('button', 'big-close', null, 'big-preview-close');
  x.type = 'button';
  x.append(svgOf(ICON.close));
  x.title = translate('bigClose') + ' (Esc)';
  x.setAttribute('aria-label', translate('bigClose'));
  x.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) closeBig(); });
  const grid = makeElement('div', 'big-grid', null, 'big-preview-group');
  grid.style.setProperty('--columns', Math.min(4, entry.tabs.length));
  for (const tab of entry.tabs.slice(0, 8)) {
    const cell = makeElement('figure', 'big-cell', null, 'big-preview-group-tab');
    const preview = state.previews[tab.id];
    const picture = makeElement('div', 'big-picture', null, 'big-preview-group-picture');
    if (preview && preview.img) { const image = makeElement('img', '', null, 'big-preview-image'); image.src = preview.img; image.alt = ''; picture.append(image); }
    else { const image = makeElement('img', 'group-favicon', null, 'big-preview-none-favicon'); image.src = favicon(urlOf(tab)); image.alt = ''; picture.append(image); }
    cell.append(picture, makeElement('figcaption', '', tabName(tab), 'big-preview-group-title'));
    grid.append(cell);
  }
  if (entry.tabs.length > 8) grid.append(makeElement('p', 'big-more', translate('groupMoreCount', { count: entry.tabs.length - 8 }), 'big-preview-group-more'));
  box.append(head, x, grid);
  box.addEventListener('click', (event) => event.stopPropagation());
  back.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) closeBig(); });
  back.append(box);
  elements.app.append(back);
  updateInert();
  x.focus({ preventScroll: true });
}

// ---- drag to reorder ("By order" only: there the cards are the tab strip, so a drop is a real move).
// ------------------------------------------------------------ drag and drop
// What can be dragged: open tabs (a card, or the ticked cards), a group's tile, a page that isn't open (a recently
// closed tab, a snoozed one, a starred page: its card), or a link from elsewhere (another window, another app).
// Where it goes, and what that does:
//   - a tab's card, By order: before or after it (tabs and groups move there; a page opens there, behind Windowful tabs);
//   - a group's tile: into the group (tabs join it at its end; a page opens at its end);
//   - the open tabs (anywhere on their list): a page opens there, at the end, behind Windowful tabs, which stays (in the
//     group view: in that group);
//   - a window in the list on the left: tabs and groups move to it (Undo moves them back); a page opens in it;
//   - Snoozed: the snooze choices open for the tabs (or the closed tab, the starred page);
//   - Recently closed: the tabs close (Undo reopens them).
// While something is dragged, the places that take it are outlined (.drop-ok), the one under the pointer more so.
let drag = null; // { ids } (tabs), { group } (a tile's group id), { page } (a card's entry), or null
const DROP_CLASSES = ['drop-before', 'drop-after', 'drop-into', 'drop-zone'];
const clearDrop = () => document.querySelectorAll(DROP_CLASSES.map((className) => '.' + className).join(', ')).forEach((node) => node.classList.remove(...DROP_CLASSES));
const showDrop = (node, className) => { if (node.classList.contains(className)) return; clearDrop(); node.classList.add(className); };
// A drop on the card's half toward the end goes after it: its right half, or its left half right to left.
const dropAfter = (card, event) => { const bounds = card.getBoundingClientRect(); return (event.clientX > bounds.left + bounds.width / 2) !== isRtl(); };
// What is dragged: ours, or a link from elsewhere (only its kind can be read until it is dropped).
const dragged = (event) => drag || (event.dataTransfer && [...(event.dataTransfer.types || [])].includes('text/uri-list') ? { link: true } : null);
// The address(es) a dropped link carries: web pages only.
const droppedLinks = (event) => String(event.dataTransfer.getData('text/uri-list') || '').split(/\r?\n/).map((address) => address.trim()).filter((address) => address && !address.startsWith('#') && /^(https?|ftp|file):/i.test(address)).slice(0, 20);
function startDrag(what, card, event, text) {
  drag = what;
  event.dataTransfer.effectAllowed = what.page ? 'copyMove' : 'move';
  event.dataTransfer.setData('text/plain', text);
  card.classList.add('dragging');
  document.querySelectorAll('.droppable').forEach((node) => node.classList.toggle('drop-ok', !!node._takes(what)));
}
function endDrag() {
  drag = null;
  clearDrop();
  document.querySelectorAll('.dragging, .drop-ok').forEach((node) => node.classList.remove('dragging', 'drop-ok'));
}
// A place that takes drops: `takes(what)` says whether it takes this (truthy), `run(what, e)` does the drop.
function dropZone(node, takes, run, className = 'drop-zone') {
  node.classList.add('droppable');
  node._takes = takes;
  // (dragenter too: Chrome takes a drop only where both were cancelled)
  const over = (event) => {
    const what = dragged(event);
    if (!what || !takes(what) || event.defaultPrevented) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = what.ids || what.group !== undefined ? 'move' : 'copy';
    showDrop(node, className);
  };
  node.addEventListener('dragenter', over);
  node.addEventListener('dragover', over);
  node.addEventListener('dragleave', (event) => { if (!node.contains(event.relatedTarget)) node.classList.remove(className); });
  node.addEventListener('drop', (event) => {
    const what = dragged(event);
    if (!what || !takes(what) || event.defaultPrevented) return;
    event.preventDefault();
    endDrag();
    if (pointerAllowed()) Promise.resolve(run(what, event)).catch((error) => toast(translate('errorMove'), error));
  });
}
// What a drop on this card does: 'into' (a group's tile), 'before' / 'after' (By order), or null (the list around
// it may take it instead).
function cardDrop(entry, card, event, what) {
  if (!what) return null;
  const tile = entry.kind === 'group', reorder = state.sort === 'order';
  const side = reorder ? (dropAfter(card, event) ? 'after' : 'before') : null;
  if (what.ids) return what.ids.some((id) => cardTabs(entry).some((x) => x.id === id)) ? null : tile ? 'into' : side;
  if (what.group !== undefined) return tile && what.group === entry.group.id ? null : side;
  return tile ? 'into' : side; // a page, a link
}
function dragToMove(card, entry) {
  const tile = entry.kind === 'group';
  card.draggable = true;
  card.addEventListener('dragstart', (event) => {
    startDrag(tile ? { group: entry.group.id } : { ids: state.picked.has(entry.tab.id) ? [...state.picked] : [entry.tab.id] }, card, event, tile ? groupName(entry.group) : urlOf(entry.tab));
  });
  card.addEventListener('dragend', endDrag);
  const over = (event) => {
    const action = cardDrop(entry, card, event, dragged(event));
    if (!action) return; // (the open tabs around it may take it)
    event.preventDefault();
    event.dataTransfer.dropEffect = drag && (drag.ids || drag.group !== undefined) ? 'move' : 'copy';
    showDrop(card, 'drop-' + action);
  };
  card.addEventListener('dragenter', over); // (both: Chrome takes a drop only where both were cancelled)
  card.addEventListener('dragover', over);
  card.addEventListener('dragleave', (event) => { if (!card.contains(event.relatedTarget)) card.classList.remove(...DROP_CLASSES); });
  card.addEventListener('drop', (event) => {
    const what = dragged(event), action = cardDrop(entry, card, event, what);
    if (!action) return;
    event.preventDefault();
    const links = what.link ? droppedLinks(event) : null;
    endDrag();
    if (!pointerAllowed()) return;
    const after = action === 'after';
    const done = what.ids ? (tile ? addToGroup(what.ids, entry.group) : moveTabs(what.ids, entry.tab, after))
      : what.group !== undefined ? moveGroup(what.group, entry, after)
      : openDropped(what.page || links, tile ? { group: entry.group } : { near: entry.tab, after });
    done.catch((error) => toast(translate('errorMove'), error));
  });
}
// A page's card (recently closed, snoozed, starred): dragged to be opened somewhere. A closed window isn't (Chrome
// alone brings one back).
function dragToOpen(card, entry) {
  if (entry.kind === 'closed' && entry.item.kind === 'window') return;
  card.draggable = true;
  card.addEventListener('dragstart', (event) => startDrag({ page: entry }, card, event, entry.item.url));
  card.addEventListener('dragend', endDrag);
}
// Open what was dropped (a page's card entry, or links), behind Windowful tabs, which stays: next to a tab (`near`, `after`),
// at the end of a group, or at the end of a window (`windowId`, else the one Windowful tabs was opened from). A recently
// closed tab then leaves that list, a snoozed one its snooze.
async function openDropped(what, { near = null, after = true, group = null, windowId = null } = {}) {
  const urls = Array.isArray(what) ? what : [what.item.url];
  if (!urls.length) return;
  let targetWindowId = windowId || CONTEXT.sourceWindow, index;
  if (group) {
    const members = (await chrome.tabs.query({ groupId: group.id })).sort((firstTab, secondTab) => firstTab.index - secondTab.index);
    const last = members[members.length - 1];
    if (last) { targetWindowId = last.windowId; index = last.index + 1; } else group = null; // (the group is gone)
  } else if (near) {
    const at = await chrome.tabs.get(near.id);
    targetWindowId = at.windowId;
    index = at.index + (after ? 1 : 0);
  }
  const made = [];
  for (const url of urls) {
    const tab = await chrome.tabs.create({ url, windowId: targetWindowId, active: false, ...(index !== undefined ? { index: index++ } : {}) });
    made.push(tab.id);
  }
  if (group && chrome.tabs.group) await chrome.tabs.group({ tabIds: made, groupId: group.id });
  if (!Array.isArray(what)) {
    if (what.kind === 'closed') await hideClosed({ [closedKey(what.item)]: what.item.timestamp || Date.now() }).catch(() => {}); // Chrome's own entry would stay
    if (what.kind === 'snoozed') state.snoozed = await removeSnoozed([what.item.id]).catch(() => state.snoozed);
  }
  const back = !Array.isArray(what) && (what.kind === 'closed' || what.kind === 'snoozed' || what.kind === 'member'); // (a workspace's closed tab: its tab again)
  toast(group ? translate('groupAddedCount', { count: made.length, name: groupName(group) }) : translate(back ? 'reopenedCount' : 'openedCount', { count: made.length }));
  if (!Array.isArray(what) && what.kind === 'closed') await loadClosed();
  await reload();
}
// Tabs (or a group) dropped on a window in the list on the left, or sent there with "Move to ▸": to the end of that window.
// Undo moves them back. The tab Windowful tabs is drawn over, among them: it goes along, to that window, and Windowful tabs closes.
async function moveToWindow(what, windowId) {
  const tabs = what.group !== undefined ? state.tabs.filter((x) => x.groupId === what.group) : state.tabs.filter((x) => what.ids.includes(x.id));
  const moving = tabs.filter((x) => x.windowId !== windowId).sort((firstTab, secondTab) => firstTab.windowId - secondTab.windowId || firstTab.index - secondTab.index);
  if (!moving.length) return;
  const undo = undoRecord(moving);
  const includesOwnTab = CONTEXT.mode === 'overlay' && moving.some((x) => x.id === CONTEXT.sourceTab);
  if (what.group !== undefined) await chrome.tabGroups.move(what.group, { windowId, index: -1 });
  else {
    await chrome.tabs.move(moving.map((x) => x.id), { windowId, index: -1 });
    await regroup(undo.map((x) => ({ x, tab: { id: x.id } }))); // their groups go along (one of each, there)
  }
  state.picked.clear();
  if (includesOwnTab) { await chrome.tabs.update(CONTEXT.sourceTab, { active: true }).catch(() => {}); await chrome.windows.update(windowId, { focused: true }).catch(() => {}); return finish('switch'); }
  await reload();
  pushUndo(undo, 'move', translate('movedToCount', { count: undo.length, window: windowLabel(windowId) }));
}
// The lists that take drops (set up once: they stay as the cards change).
function setupDropZones() {
  const openSection = elements.openGrid.closest('section');
  dropZone(openSection, (what) => what.page || what.link, (what, event) => {
    const group = state.inGroup !== null ? state.groups.get(state.inGroup) : null;
    return openDropped(what.page || droppedLinks(event), group ? { group: { id: group.id, title: group.title } } : { windowId: typeof state.scope === 'number' ? state.scope : CONTEXT.sourceWindow });
  });
  // (the snooze choices at the pointer; "Pick a time…" below the section's title)
  dropZone(elements.snoozedSection, (what) => what.ids || (what.page && what.page.kind !== 'snoozed'), (what, event) => {
    const anchor = byId('snoozed-heading'), at = { at: { x: event.clientX, y: event.clientY } };
    if (what.ids) return snoozeMenu(state.tabs.filter((x) => what.ids.includes(x.id)), anchor, undefined, at);
    const pageItem = what.page.item;
    return snoozeMenu([], anchor, (when) => snoozeClosed(pageItem, when), at);
  });
  dropZone(elements.closedSection, (what) => what.ids || what.group !== undefined, (what) => closeMany(what.group !== undefined ? state.tabs.filter((x) => x.groupId === what.group) : state.tabs.filter((x) => what.ids.includes(x.id))));
}
// Move tabs, in their tab-strip order, to just before or after `target`. One at a time, each placed
// right after the one before it, reading fresh positions every step (each move shifts the others).
async function moveTabs(tabIds, target, after) {
  const moving = state.tabs.filter((x) => tabIds.includes(x.id) && x.id !== target.id).sort((firstTab, secondTab) => firstTab.index - secondTab.index);
  let anchor = target.id, behind = after;
  for (const x of moving) {
    const [currentTab, at] = await Promise.all([chrome.tabs.get(x.id), chrome.tabs.get(anchor)]);
    let index = at.index + (behind ? 1 : 0);
    if (currentTab.windowId === at.windowId && currentTab.index < index) index--; // it leaves its old place first
    await chrome.tabs.move(x.id, { windowId: at.windowId, index }); // (into another window, with Show all windows)
    anchor = x.id; behind = true;
  }
  state.picked.clear();
  await reload();
}
// Move a whole group to just before or after `target` (a tab's card, or another group's tile), as one block.
async function moveGroup(id, target, after) {
  const strip = (groupId) => chrome.tabs.query({ groupId }).then((list) => list.sort((firstTab, secondTab) => firstTab.index - secondTab.index));
  const mine = await strip(id);
  if (!mine.length) return;
  let windowId, index;
  if (target.kind === 'group') {
    const theirs = await strip(target.group.id);
    windowId = theirs[0].windowId;
    index = after ? theirs[theirs.length - 1].index + 1 : theirs[0].index;
  } else {
    const at = await chrome.tabs.get(target.tab.id);
    windowId = at.windowId;
    index = at.index + (after ? 1 : 0);
  }
  if (mine[0].windowId === windowId && mine[0].index < index) index -= mine.length; // it leaves its old place first
  await chrome.tabGroups.move(id, { windowId, index });
  await reload();
}
// Tabs into a group (dropped on its tile, or "Add to group"), appended: each goes after the group's last tab (into its
// window, in the tab strip's order), then joins it. A pinned tab is unpinned first (a group holds none).
async function addToGroup(tabIds, group) {
  const tabs = state.tabs.filter((x) => tabIds.includes(x.id) && x.groupId !== group.id).sort((firstTab, secondTab) => firstTab.windowId - secondTab.windowId || firstTab.index - secondTab.index);
  if (!tabs.length) return;
  for (const x of tabs) {
    if (x.pinned) await chrome.tabs.update(x.id, { pinned: false });
    const members = (await chrome.tabs.query({ groupId: group.id })).sort((firstTab, secondTab) => firstTab.index - secondTab.index);
    const last = members[members.length - 1];
    if (last) {
      const currentTab = await chrome.tabs.get(x.id);
      let index = last.index + 1;
      if (currentTab.windowId === last.windowId && currentTab.index < index) index--; // it leaves its old place first
      await chrome.tabs.move(x.id, { windowId: last.windowId, index });
    }
    await chrome.tabs.group({ tabIds: [x.id], groupId: group.id });
  }
  state.picked.clear();
  toast(translate('groupAddedCount', { count: tabs.length, name: groupName(group) }));
  await reload();
}

// Unloading a tab makes Chrome swap it out for a moment, which would jolt the switcher. So a tab put to
// sleep here is only marked (a moon on its card); it is unloaded as Windowful tabs closes. Clicking again unmarks.
async function sleepTabs(tabs) {
  const sleepableTabs = tabs.filter((x) => !x.active && !x.discarded); // Chrome won't unload the tab you're looking at
  if (!sleepableTabs.length) return toast(translate('sleptNone'));
  const undo = sleepableTabs.every((x) => state.toSleep.has(x.id));
  sleepableTabs.forEach((x) => (undo ? state.toSleep.delete(x.id) : state.toSleep.add(x.id)));
  const changed = new Set(tabs.map((x) => x.id).filter((id) => state.picked.has(id)).concat(sleepableTabs.map((x) => x.id)));
  tabs.forEach((x) => state.picked.delete(x.id)); // (only the tabs acted on lose their ticks)
  toast(undo ? translate('sleepUndone') : translate('sleepLaterCount', { count: sleepableTabs.length }));
  if (state.filter) refresh(); // (the Asleep filter may show or hide them now)
  else redraw((entry) => entry.kind === 'tab' && changed.has(entry.tab.id));
}

async function pinTabs(tabs) {
  const pin = !tabs.every((x) => x.pinned);
  for (const x of tabs) await chrome.tabs.update(x.id, { pinned: pin }).catch(() => {});
  toast(translate(pin ? 'pinnedCount' : 'unpinnedCount', { count: tabs.length }));
  await reload();
}

async function muteTabs(tabs) {
  const mute = !tabs.every((x) => x.mutedInfo && x.mutedInfo.muted);
  for (const x of tabs) await chrome.tabs.update(x.id, { muted: mute }).catch(() => {});
  toast(translate(mute ? 'mutedCount' : 'unmutedCount', { count: tabs.length }));
  await reload();
}

// ---- the other tabs (a card's menu, the palette): every tab in every window but this one, put to sleep or muted at once.
// Asleep: never the tab a window shows, nor one playing sound or pinned; they sleep as Windowful tabs closes, as "Put to
// sleep" does. Muted: those playing sound now. Undo takes either back.
const everyTab = async () => (await chrome.tabs.query({ windowType: 'normal' })).filter((x) => !x.incognito && !isOwnUrl(urlOf(x)));
async function sleepOthers(tab) {
  const others = (await everyTab()).filter((x) => x.id !== tab.id && !x.active && !x.discarded && !x.audible && !x.pinned && !state.toSleep.has(x.id));
  if (state.done) return;
  if (!others.length) return toast(translate('othersSleepNone'));
  const ids = new Set(others.map((x) => x.id));
  const show = () => (state.filter ? refresh() : redraw((entry) => cardTabs(entry).some((x) => ids.has(x.id)))); // (the Asleep filter shows them, or hides them again)
  ids.forEach((id) => state.toSleep.add(id));
  show();
  toast(translate('sleepLaterCount', { count: ids.size }), null, { label: translate('undo'), run: () => { ids.forEach((id) => state.toSleep.delete(id)); show(); toast(translate('sleepUndone')); } });
}
async function muteOthers(tab) {
  const others = (await everyTab()).filter((x) => x.id !== tab.id && x.audible && !isMuted(x));
  if (state.done) return;
  if (!others.length) return toast(translate('othersMuteNone'));
  for (const x of others) await chrome.tabs.update(x.id, { muted: true }).catch(() => {});
  await reload();
  toast(translate('mutedCount', { count: others.length }), null, { label: translate('undo'), run: async () => {
    for (const x of others) await chrome.tabs.update(x.id, { muted: false }).catch(() => {});
    await reload();
    toast(translate('unmutedCount', { count: others.length }));
  } });
}

// Pages open more than once (same address, ignoring the #part and a trailing slash).
function duplicateUrls() {
  const counts = new Map();
  for (const x of state.tabs) { const key = normalizeUrl(urlOf(x)); if (key && /^https?:|^file:/.test(urlOf(x))) counts.set(key, (counts.get(key) || 0) + 1); }
  return new Set([...counts].filter(([, count]) => count > 1).map(([key]) => key));
}
// The same page open more than once: keep one (pinned first, then the most recently used), close the rest.
// Worked out once per list of tabs (a redraw asks for every card in the duplicates view); derive() starts afresh.
let duplicateMemo = null; // { tabs, list, ids }
function duplicates() {
  if (duplicateMemo && duplicateMemo.tabs === state.tabs) return duplicateMemo.list;
  const seen = new Map();
  const duplicateTabs = [];
  // The one kept: pinned first, then one in a tab group, then the most recently used (state.tabs is most recent first).
  const order = [...state.tabs].sort((firstTab, secondTab) => (secondTab.pinned ? 1 : 0) - (firstTab.pinned ? 1 : 0) || (secondTab.groupId >= 0 ? 1 : 0) - (firstTab.groupId >= 0 ? 1 : 0));
  for (const x of order) {
    const key = normalizeUrl(urlOf(x));
    if (!key || !/^https?:|^file:/.test(urlOf(x))) continue;
    if (seen.has(key)) duplicateTabs.push(x); else seen.set(key, x);
  }
  duplicateMemo = { tabs: state.tabs, list: duplicateTabs, ids: new Set(duplicateTabs.map((x) => x.id)) };
  return duplicateTabs;
}
const duplicateIds = () => (duplicates(), duplicateMemo.ids); // the ids of the copies that close
async function closeDuplicates() {
  if (!state.duplicatesView) return duplicatesView(true); // first show which tabs are copies
  const duplicateTabs = duplicates();
  if (!duplicateTabs.length) return;
  state.duplicatesView = false;
  await closeMany(duplicateTabs);
}
// The toolbar button's "Close duplicate tabs" (its right-click menu): the copies first, as from the palette (each card says
// whether it stays or closes; their button closes them, with Undo), or a note that no page is open more than once.
function showDuplicates() {
  if (state.done) return;
  closePops();
  if (!duplicates().length) return toast(translate('duplicatesNoneOpen'));
  duplicatesView(true);
}

// ---- sound: a speaker in the header of a tab that is playing (a crossed-out one when muted), and a
// mute button among every card's quick buttons. Both mute or unmute just that tab.
const isMuted = (tab) => !!(tab.mutedInfo && tab.mutedInfo.muted);
function audioBadge(tab) {
  const muted = isMuted(tab);
  // (a card without buttons, Settings -> Cards: only says it; its menu mutes it)
  if (!closeButtonShown()) {
    const badge = makeElement('span', 'badge audio' + (muted ? '' : ' on'), null, 'card-audio');
    badge.append(svgOf(muted ? ICON.muted : ICON.speaker));
    badge.title = translate('cardSound', { state: muted ? 'muted' : 'playing' });
    badge.setAttribute('role', 'img');
    badge.setAttribute('aria-label', badge.title);
    return badge;
  }
  const button = makeElement('button', 'badge audio' + (muted ? '' : ' on'), null, 'card-audio');
  button.type = 'button';
  button.append(svgOf(muted ? ICON.muted : ICON.speaker));
  button.title = translate(muted ? 'tabUnmute' : 'tabMute');
  button.setAttribute('aria-label', button.title);
  button.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) toggleMute(tab).catch((error) => toast(translate('errorMute'), error)); });
  return button;
}
// Pin / unpin one tab. Chrome moves it to (or out of) the pinned tabs at the start of the tab strip,
// so the list is read again.
async function togglePin(tab) {
  const pinned = !tab.pinned;
  try {
    await chrome.tabs.update(tab.id, { pinned });
  } catch (error) {
    // "Tabs cannot be edited right now": Chrome is busy with the tab strip for a moment. Once more.
    await new Promise((resolve) => setTimeout(resolve, 150));
    try { await chrome.tabs.update(tab.id, { pinned }); }
    catch (retryError) { await reload(); return toast(translate('errorPin'), retryError); }
  }
  await reload(); // what Chrome now has, whatever happened
  const now = state.tabs.find((x) => x.id === tab.id);
  toast(translate(now && now.pinned ? 'pinnedOne' : 'unpinnedOne', { title: tabTitle(tab) || siteOf(urlOf(tab)) }));
}
async function toggleMute(tab) {
  const muted = !isMuted(tab);
  await chrome.tabs.update(tab.id, { muted });
  tab.mutedInfo = { ...(tab.mutedInfo || {}), muted }; // show it right away
  if (state.filter) refresh({ keepKey: 't' + tab.id }); // (the Audio filter may hide it now)
  else redraw((entry) => entry.kind === 'tab' && entry.tab.id === tab.id, { keepKey: 't' + tab.id });
}

// Reload a tab (a sleeping one wakes up). The page Windowful tabs is drawn over (overlay) reloads with it gone.
async function reloadTab(tab) {
  await chrome.tabs.reload(tab.id);
  if (CONTEXT.mode === 'overlay' && tab.id === CONTEXT.sourceTab) return finish('cancel');
  toast(translate('reloadingOne', { title: tabTitle(tab) || siteOf(urlOf(tab)) }));
}
// Duplicate a tab: the copy opens right after it, in the background, so Windowful tabs stays open and shows it. In its group
// too, as Chrome's own Duplicate does (Chrome leaves a tab opened after a group's last one outside it).
async function duplicateTab(tab) {
  const copy = await chrome.tabs.create({ url: urlOf(tab), windowId: tab.windowId, index: tab.index + 1, active: false, pinned: !!tab.pinned, openerTabId: tab.id });
  if (tab.groupId >= 0 && !tab.pinned && copy && copy.groupId !== tab.groupId && chrome.tabs.group) await chrome.tabs.group({ tabIds: copy.id, groupId: tab.groupId }).catch(() => {});
  await reload();
  toast(translate('duplicatedOne', { title: tabTitle(tab) || siteOf(urlOf(tab)) }));
}

// ---- the media player, right of the search box: what plays in the tabs (its picture, title and buttons), and
// the chevron's list of everything playable in every tab. The pages say what they play (media-hook.js), the
// background keeps it (KEY.MEDIA), and every change of it is read again here (listen(): refreshMedia). The
// buttons act in the page itself (utils/media.js) and show the change at once; the page's report confirms it.
const currentMedia = () => state.media.find((mediaItem) => mediaItem.tabId === state.mediaCurrent) || state.media[0] || null;
const mediaPreview = (mediaItem) => state.previews[mediaItem.tabId] || state.mediaPreviews[normalizeUrl(urlOf(mediaItem.tab))] || null;
// The picture (the tab's screenshot, else its icon), made once per tab and capture and reused by every redraw.
const mediaPictures = new Map();
function mediaPicture(mediaItem, testid) {
  const preview = mediaPreview(mediaItem);
  const cacheKey = testid + '|' + mediaItem.tabId + '|' + (preview && preview.img ? (preview.t || 0) + ':' + preview.img.length : urlOf(mediaItem.tab));
  let picture = mediaPictures.get(cacheKey);
  if (!picture) {
    if (preview && preview.img) { picture = makeElement('img', 'media-shot', null, testid + '-preview'); picture.decoding = 'async'; picture.src = preview.img; }
    else { picture = makeElement('img', 'media-favicon', null, testid + '-favicon'); picture.src = favicon(urlOf(mediaItem.tab)); }
    picture.alt = '';
    if (mediaPictures.size > 100) mediaPictures.clear();
    mediaPictures.set(cacheKey, picture);
  }
  return picture;
}
// Previews of media tabs the cards don't show (other windows): read once each.
async function loadMediaPreviews() {
  const want = state.media.filter((mediaItem) => !state.previews[mediaItem.tabId] && !state.previewPending.has(mediaItem.tabId) && !(normalizeUrl(urlOf(mediaItem.tab)) in state.mediaPreviews));
  if (!want.length) return;
  const previews = await readPreviews(want.map((mediaItem) => urlOf(mediaItem.tab))).catch(() => ({}));
  for (const mediaItem of want) { const key = normalizeUrl(urlOf(mediaItem.tab)); state.mediaPreviews[key] = previews[key] || null; }
}
function paintToggle(button, playing) {
  button.replaceChildren(svgOf(playing ? ICON.pause : ICON.play));
  button.title = translate(playing ? 'mediaPause' : 'mediaPlay'); // the label says what a press does
  button.setAttribute('aria-label', button.title);
}
// Drawn with every render(), so only a change touches the page.
let playerSignature = '';
function renderPlayer() {
  if (preference('showPlayer') === false) { elements.player.hidden = true; playerSignature = ''; return; }
  const mediaItem = currentMedia();
  if (!mediaItem) {
    if (elements.player.contains(document.activeElement)) elements.search.focus({ preventScroll: true });
    elements.player.hidden = true;
    playerSignature = '';
    return;
  }
  elements.player.hidden = false;
  const preview = mediaPreview(mediaItem);
  const signature = [mediaItem.tabId, mediaItem.frameId, mediaItem.title, mediaItem.artist, mediaItem.site, mediaItem.playing, mediaItem.canPrevious, mediaItem.canNext, preview ? preview.t : 0, uiLang()].join('\n');
  if (signature === playerSignature) return;
  playerSignature = signature;
  if (!elements.playerPrevious.firstChild) { elements.playerPrevious.append(svgOf(ICON.previous)); elements.playerNext.append(svgOf(ICON.next)); elements.playerMore.append(svgOf(ICON.chevron)); }
  elements.playerPicture.replaceChildren(mediaPicture(mediaItem, 'player'));
  elements.playerTitle.textContent = mediaItem.title || mediaItem.site || translate('untitled');
  elements.playerSubtitle.textContent = mediaItem.artist || mediaItem.site;
  elements.playerTitle.parentElement.title = mediaItem.title;
  elements.playerPrevious.disabled = !mediaItem.canPrevious;
  elements.playerNext.disabled = !mediaItem.canNext;
  paintToggle(elements.playerToggle, mediaItem.playing);
}
const renderMedia = () => { renderPlayer(); renderMediaList(); };

// Read what plays again (a page reported a change). Changes during a read are read once more after it.
let mediaLoading = null, mediaAgain = false;
function refreshMedia() {
  if (mediaLoading) { mediaAgain = true; return mediaLoading; }
  mediaLoading = (async () => {
    do {
      mediaAgain = false;
      const list = await loadMedia().catch(() => null);
      if (state.done) return;
      if (list) state.media = list;
      await loadMediaPreviews();
      if (!state.done) renderMedia();
    } while (mediaAgain && !state.done);
  })().finally(() => { mediaLoading = null; });
  return mediaLoading;
}

// A button: play / pause ('toggle'), previous or next. The player and the list show the new state at once;
// if the page doesn't act, they go back and a note says so.
async function mediaCommand(mediaItem, action) {
  if (action === 'toggle') action = mediaItem.playing ? 'pause' : 'play';
  const wasPlaying = mediaItem.playing;
  if (action === 'play' || action === 'pause') { mediaItem.playing = action === 'play'; renderMedia(); }
  let ok = false, error = null;
  try { ok = await mediaAction(mediaItem.tabId, mediaItem.frameId, action); } catch (caughtError) { error = caughtError; }
  if (ok || state.done) return;
  mediaItem.playing = wasPlaying;
  renderMedia();
  toast(translate('mediaFailed'), error);
}
// The player's own buttons act on what it shows, and keep showing it (the list puts what plays first,
// which would otherwise swap it for another tab's media the moment it is paused).
function playerCommand(action) {
  const mediaItem = currentMedia();
  if (!mediaItem) return;
  state.mediaCurrent = mediaItem.tabId;
  mediaCommand(mediaItem, action);
}
// The palette's media actions: a page that doesn't act fails the action (runAction then says so and keeps the palette).
async function paletteMedia(action) {
  const mediaItem = currentMedia();
  state.mediaCurrent = mediaItem.tabId;
  if (action === 'toggle') action = mediaItem.playing ? 'pause' : 'play';
  if (!(await mediaAction(mediaItem.tabId, mediaItem.frameId, action))) throw new Error('the page did not act');
}
function pickMedia(mediaItem) {
  state.mediaCurrent = mediaItem.tabId;
  renderMedia();
}
async function goToMedia(mediaItem) {
  if (state.done) return;
  try { await switchToTab(mediaItem.tab); } catch (error) { console.warn('[Windowful tabs] could not open the tab:', error && error.message); finish('cancel'); }
}

// The chevron's list: like Settings, a card that takes the focus, keeps Tab inside, and closes with Esc,
// a press outside or the chevron again, giving the focus back to the chevron.
let mediaOrder = []; // tab ids in the order the open list shows them: rows don't jump while you use them
function openMediaList() {
  const open = document.querySelector('.popover.media-popover');
  closePops();
  if (open || !state.media.length) return;
  const anchor = elements.playerMore;
  const popover = makeElement('div', 'popover media-popover', null, 'media-list');
  popover.id = 'media-list';
  popover.setAttribute('role', 'dialog');
  popover.setAttribute('aria-modal', 'true'); // Tab stays in it (keepFocusIn) until it closes
  popover.setAttribute('aria-label', translate('mediaList'));
  const rows = makeElement('div', 'media-list', null, 'media-rows');
  popover.append(makeElement('h4', '', translate('mediaList'), 'media-list-title'), rows);
  popover.addEventListener('click', (event) => event.stopPropagation());
  popover.addEventListener('keydown', (event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); popover.close(); } });
  const outside = (event) => { if (!popover.contains(event.target) && !anchor.contains(event.target)) popover.close(); };
  popover.close = () => {
    if (!popover.isConnected) return;
    popover.remove();
    mediaOrder = [];
    document.removeEventListener('mousedown', outside, true);
    anchor.setAttribute('aria-expanded', 'false');
    anchor.removeAttribute('aria-controls');
    (elements.player.hidden ? elements.search : anchor).focus({ preventScroll: true });
  };
  elements.app.append(popover);
  anchor.setAttribute('aria-expanded', 'true');
  anchor.setAttribute('aria-controls', popover.id);
  renderMediaList();
  dropFrom(popover, anchor.getBoundingClientRect()); // drops down from the player
  setTimeout(() => { if (popover.isConnected) document.addEventListener('mousedown', outside, true); }, 0);
  const focusTarget = popover.querySelector('.media-row.on [data-testid="media-row-toggle"]') || tabbables(popover)[0];
  if (focusTarget) focusTarget.focus({ preventScroll: true });
}
function renderMediaList() {
  const popover = document.querySelector('.popover.media-popover');
  if (!popover) return;
  if (!state.media.length) return popover.close();
  const rank = new Map(mediaOrder.map((id, i) => [id, i]));
  const at = (mediaItem) => (rank.has(mediaItem.tabId) ? rank.get(mediaItem.tabId) : rank.size); // new ones go last, in their own order
  const list = [...state.media].sort((firstMedia, secondMedia) => at(firstMedia) - at(secondMedia));
  mediaOrder = list.map((mediaItem) => mediaItem.tabId);
  // The rows are built again: the focus goes back to the same button of the same row.
  const activeElement = document.activeElement;
  const row0 = activeElement && popover.contains(activeElement) ? activeElement.closest('.media-row') : null;
  const back = row0 ? { tab: row0.dataset.tab, id: activeElement.dataset.testid } : null;
  const rows = popover.querySelector('.media-list');
  const current = currentMedia();
  rows.replaceChildren(...list.map((mediaItem) => mediaRow(mediaItem, mediaItem === current)));
  if (!back) return;
  const row = [...rows.children].find((x) => x.dataset.tab === back.tab);
  const control = row && row.querySelector(`[data-testid="${back.id}"]`);
  (control && !control.disabled ? control : row ? row.querySelector('[data-testid="media-row-toggle"]') : tabbables(popover)[0] || popover).focus({ preventScroll: true });
}
// One row: picture, title, site and whether it plays, then its own previous / play-pause / next, and "Go to tab".
// Only those buttons take the focus: the row itself isn't a control and has no look of its own when it is the
// one the player shows (aria-current says so); a press on it shows it there.
function mediaRow(mediaItem, current) {
  const row = makeElement('div', 'media-row' + (current ? ' on' : ''), null, 'media-row');
  row.dataset.tab = String(mediaItem.tabId);
  if (current) row.setAttribute('aria-current', 'true');
  const pick = makeElement('span', 'media-pick', null, 'media-row-pick');
  const picture = makeElement('span', 'media-picture', null, 'media-row-picture');
  picture.append(mediaPicture(mediaItem, 'media-row'));
  const text = makeElement('span', 'media-text', null, 'media-row-text');
  text.append(makeElement('span', 'media-title', mediaItem.title || mediaItem.site || translate('untitled'), 'media-row-title'), makeElement('span', 'media-site', mediaItem.site, 'media-row-site'));
  const equalizer = makeElement('span', 'media-equalizer' + (mediaItem.playing ? ' on' : ''), null, 'media-row-eq');
  equalizer.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < 3; i++) equalizer.append(makeElement('i', '', null, 'media-row-eq-bar'));
  pick.append(picture, text, equalizer, makeElement('span', 'screen-reader-only', translate(mediaItem.playing ? 'mediaPlaying' : 'mediaPaused'), 'media-row-state'));
  pick.title = mediaItem.title;
  const go = makeElement('button', 'player-button', null, 'media-row-goto');
  go.type = 'button';
  go.title = translate('mediaGoTo');
  go.setAttribute('aria-label', go.title);
  go.append(svgOf(ICON.goto));
  go.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) goToMedia(mediaItem); });
  row.append(pick, mediaButton('media-row-previous', mediaItem, 'previoustrack'), mediaButton('media-row-toggle', mediaItem, 'toggle'), mediaButton('media-row-next', mediaItem, 'nexttrack'), go);
  // A press on the row (anywhere but its buttons): show it in the player. A second one soon after
  // (a double click) plays or pauses it. Counted by tab, not by element: the first press redraws the list,
  // so the second lands on a new row.
  row.addEventListener('click', (event) => {
    event.stopPropagation();
    if (!pointerAllowed()) return;
    const now = performance.now();
    const again = lastRowPress.tabId === mediaItem.tabId && now - lastRowPress.at < DOUBLE_PRESS_MILLISECONDS;
    lastRowPress = again ? { tabId: null, at: 0 } : { tabId: mediaItem.tabId, at: now };
    if (again) mediaCommand(mediaItem, 'toggle'); else pickMedia(mediaItem);
  });
  return row;
}
const DOUBLE_PRESS_MILLISECONDS = 400;
let lastRowPress = { tabId: null, at: 0 };
function mediaButton(testid, mediaItem, action) {
  const button = makeElement('button', 'player-button' + (action === 'toggle' ? ' main' : ''), null, testid);
  button.type = 'button';
  if (action === 'toggle') paintToggle(button, mediaItem.playing);
  else {
    const isPrevious = action === 'previoustrack';
    button.title = translate(isPrevious ? 'mediaPrevious' : 'mediaNext');
    button.setAttribute('aria-label', button.title);
    button.append(svgOf(isPrevious ? ICON.previous : ICON.next));
    button.disabled = !(isPrevious ? mediaItem.canPrevious : mediaItem.canNext); // the page offers no previous / next
  }
  button.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) mediaCommand(mediaItem, action); });
  return button;
}

// ---- the media downloader: the button beside the search box (#downloads-button) and its card, for the page Windowful tabs
// was opened over. It lists what that page's requests loaded, what a scan of it and its frames finds, and, after a Deep
// search, what its players hide (utils/media-downloads.js): videos at first, the largest first. Kinds, a search, six orders
// and filters narrow the list. A row's button saves it to the Downloads folder at once; ticked rows go together, and
// "Options…" sets the folder, the names, the quality, the connections, a speed limit and more (remembered for next time).
const DOWNLOAD_KINDS = ['all', ...MEDIA_KINDS];
const DOWNLOAD_KIND_LABELS = { all: 'downloadsKindAll', video: 'downloadsKindVideo', audio: 'downloadsKindAudio', image: 'downloadsKindImage', subtitle: 'downloadsKindSubtitle' };
const DOWNLOAD_KIND_ICONS = { video: 'mediaVideo', audio: 'mediaAudio', image: 'mediaImage', subtitle: 'mediaSubtitle' };
const DOWNLOAD_SORT_LABELS = {
  'size-desc': 'downloadsSortSizeDescending', 'size-asc': 'downloadsSortSizeAscending', 'name-asc': 'downloadsSortNameAscending',
  'name-desc': 'downloadsSortNameDescending', 'duration-desc': 'downloadsSortDurationDescending', 'duration-asc': 'downloadsSortDurationAscending',
};
const DOWNLOAD_SOURCE_LABELS = {
  network: 'downloadsSourceNetwork', page: 'downloadsSourcePage', deep: 'downloadsSourceDeep', site: 'downloadsSourceSite', playlist: 'downloadsSourcePlaylist', link: 'downloadsSourceLink',
};
const DOWNLOAD_MINIMUM_SIZES = [0, 100e3, 1e6, 10e6, 100e6];
const DOWNLOAD_MINIMUM_HEIGHTS = [0, 360, 480, 720, 1080, 2160];
const DOWNLOAD_MINIMUM_LENGTHS = [0, 30, 60, 300, 600, 1800]; // (seconds)
// A length as the language writes it, short ("30 s", "5 min").
const lengthText = (seconds) => new Intl.NumberFormat(uiLang(), { style: 'unit', unit: seconds < 60 ? 'second' : 'minute', unitDisplay: 'short' }).format(seconds < 60 ? seconds : seconds / 60);
const DOWNLOAD_HEIGHTS = [2160, 1440, 1080, 720, 480, 360]; // what a row found only when downloaded (a playlist's video) can ask for
const DOWNLOAD_SPEEDS = [0, 256e3, 512e3, 1e6, 2e6, 5e6, 10e6, 20e6];
const DOWNLOAD_CONNECTIONS = [1, 2, 4, 8, 16];
const DOWNLOAD_RETRIES = [0, 1, 3, 5, 10];
const DOWNLOAD_COMMANDS = ['yt-dlp', 'ffmpeg', 'curl'];
const RECORD_SPEEDS = [1, 2, 4, 8, 16];
const DOWNLOAD_PROBE_MAX = 200; // files asked about per open (LIMITS.MEDIA_PROBE_MAX at a time)
const RECORDING_POLL_MILLISECONDS = 1500;
const SITES_POLL_MILLISECONDS = 1500; // while the sites' APIs are still answering, the list is asked for again this often
const SITES_POLL_MAX = 12;
// The sites the downloader asks, as their names are written (a provider not here: its id, capitalised).
const SITE_NAMES = {
  youtube: 'YouTube', soundcloud: 'SoundCloud', spotify: 'Spotify', deezer: 'Deezer', bandcamp: 'Bandcamp', 'apple-music': 'Apple Music', qobuz: 'Qobuz', 'yandex-music': 'Yandex Music',
  vimeo: 'Vimeo', dailymotion: 'Dailymotion', twitch: 'Twitch', rutube: 'Rutube', wistia: 'Wistia', brightcove: 'Brightcove', jwplayer: 'JW Player', kaltura: 'Kaltura',
  vidyard: 'Vidyard', streamable: 'Streamable', loom: 'Loom', vk: 'VK Video', ok: 'OK.ru', dzen: 'Dzen', yandexvideo: 'Yandex Video', yandexdisk: 'Yandex Disk',
  facebook: 'Facebook', instagram: 'Instagram', twitter: 'X', tiktok: 'TikTok', reddit: 'Reddit', bilibili: 'Bilibili',
  pornhub: 'Pornhub', youporn: 'YouPorn', redtube: 'RedTube', tube8: 'Tube8', xvideos: 'XVideos', xnxx: 'XNXX', xhamster: 'xHamster', spankbang: 'SpankBang',
  eporner: 'Eporner', youjizz: 'YouJizz', kvs: 'KVS player',
  kick: 'Kick', odysee: 'Odysee', rumble: 'Rumble', peertube: 'PeerTube', bluesky: 'Bluesky', pinterest: 'Pinterest', imgur: 'Imgur', coub: 'Coub',
  archive: 'Internet Archive', ted: 'TED', bitchute: 'BitChute', ninegag: '9GAG', mux: 'Mux', cloudflare: 'Cloudflare Stream', bunny: 'Bunny Stream', apivideo: 'api.video',
};
// What a download is without Options (a row's own button), and what Options starts from until changed there.
const DOWNLOAD_DEFAULTS = Object.freeze({
  folder: '', pattern: '{name}', conflict: 'uniquify', saveAs: false, connections: 1, speedLimit: 0, retries: 3, showWhenDone: false, audio: true, convert: '', tags: true, subtitles: '', zip: false,
});
const emptyDownloadFilters = () => ({ format: '', minSize: 0, minHeight: 0, minDuration: 0, source: '', site: '', best: false, notDownloaded: false });
const downloader = {
  items: [], answer: null, loading: false, kind: 'all', kindChosen: false, query: '', sort: 'size-desc', filters: emptyDownloadFilters(),
  filtersOpen: false, selected: new Set(), lastTicked: null, variants: new Map(), probing: new Set(), probed: new Set(), rows: new Map(), parts: null,
  settings: { ...DOWNLOAD_DEFAULTS }, poll: 0, sitesPoll: 0, sitesPolls: 0, lookingUp: false, pendingLink: '', hidden: new Set(),
};
const mediaFiles = (message) => chrome.runtime.sendMessage({ type: MESSAGE.MEDIA_FILES, tabId: CONTEXT.sourceTab, ...message });
const downloadsOpen = () => !!(downloader.parts && downloader.parts.popover.isConnected);
const isPlayerStream = (item) => item.format === 'mse';
const isSiteRow = (item) => (item.sources || []).some((source) => source === 'site' || source === 'playlist' || source === 'link');
const isResolved = (item) => !!(item.resolve || item.match); // (its file is found when it is downloaded)
const shownVariant = (item) => downloader.variants.get(item.key) || null;
const shownSize = (item) => { const variant = shownVariant(item); return variant && variant.size ? variant.size : item.size || 0; };
const sizeText = (item) => (downloader.probing.has(item.key) ? translate('downloadsSizeChecking') : shownSize(item) > 0 ? (item.estimated ? '≈ ' : '') + formatBytes(shownSize(item), uiLang()) : '');
// A version: "1080p · VP9 · 54 MB" (a stream's sizes are guessed from its bit rate; a site's other codecs are files of their own).
const variantLabel = (variant) => [
  variant.height ? `${variant.height}p` : `${Math.round((variant.bandwidth || 0) / 1000)} kbps`, variant.codec || '', variant.size ? (variant.url ? '' : '≈ ') + formatBytes(variant.size, uiLang()) : '',
].filter(Boolean).join(' · ');
const siteName = (provider) => SITE_NAMES[provider] || String(provider || '').replace(/^./, (letter) => letter.toUpperCase());
const linkIn = (text) => { const url = asUrl(String(text || '').trim()); return url && /^https?:\/\//i.test(url) ? url : ''; };

/** What a row downloads: the version picked in its ⋯ menu when that is a file of its own (a site's other codec), else the row. */
function chosenFile(item) {
  const variant = shownVariant(item);
  if (!variant || !variant.url) return item;
  const { audio, videoOnly, ...rest } = item;
  return {
    ...rest, url: variant.url, format: variant.format || item.format, size: variant.size || 0, codec: variant.codec || item.codec,
    ...(variant.audio ? { audio: variant.audio } : {}), ...(variant.videoOnly ? { videoOnly: true } : {}),
  };
}

async function readDownloadSettings() {
  const stored = (await chrome.storage.local.get(KEY.DOWNLOAD_SETTINGS).catch(() => ({})))[KEY.DOWNLOAD_SETTINGS];
  const saved = stored && typeof stored === 'object' ? stored : {};
  downloader.settings = { ...DOWNLOAD_DEFAULTS, ...Object.fromEntries(Object.entries(saved).filter(([key]) => Object.hasOwn(DOWNLOAD_DEFAULTS, key))) };
  downloader.sort = SORT_ORDERS.includes(saved.sort) ? saved.sort : 'size-desc';
}
function saveDownloadSettings(changes) {
  Object.assign(downloader.settings, changes);
  chrome.storage.local.set({ [KEY.DOWNLOAD_SETTINGS]: { ...downloader.settings, sort: downloader.sort } }).catch(() => {});
}

// The button: how many videos the page's requests have loaded so far, as a badge and in its name.
async function checkDownloads() {
  const answer = await mediaFiles({ action: 'find', scan: false }).catch(() => null);
  if (!downloadsOpen()) paintDownloadsButton(answer && answer.ok ? countKinds(answer.items).video : 0);
}
function paintDownloadsButton(count) {
  const badge = elements.downloadsCount;
  badge.hidden = !count;
  badge.textContent = count > 99 ? '99+' : String(count);
  const label = count ? translate('downloadsButtonCount', { count }) : translate('downloadsTitle');
  elements.downloadsButton.title = label;
  elements.downloadsButton.setAttribute('aria-label', label);
}

function openDownloads() {
  const anchor = elements.downloadsButton;
  const open = document.querySelector('.popover.downloads-popover');
  closePops();
  if (open) return;
  Object.assign(downloader, {
    items: [], answer: null, kind: 'all', kindChosen: false, query: '', filters: emptyDownloadFilters(), filtersOpen: false,
    selected: new Set(), lastTicked: null, variants: new Map(), probing: new Set(), probed: new Set(), rows: new Map(), sitesPolls: 0, lookingUp: false, pendingLink: '', hidden: new Set(),
  });
  const popover = makeElement('div', 'popover downloads-popover', null, 'downloads-popover');
  popover.id = 'downloads-popover';
  popover.setAttribute('role', 'dialog');
  popover.setAttribute('aria-modal', 'true'); // Tab stays in it (keepFocusIn) until it closes
  popover.setAttribute('aria-labelledby', 'downloads-heading');
  popover.addEventListener('click', (event) => event.stopPropagation());
  popover.addEventListener('keydown', downloadsKey);
  // A press outside closes it; not one in a menu it opened (a select's list, a row's ⋯).
  const outside = (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (target && !popover.contains(target) && !anchor.contains(target) && !target.closest('.menu')) popover.close();
  };
  popover.close = () => {
    if (!popover.isConnected) return;
    document.querySelectorAll('.menu').forEach((x) => x.close());
    stopPreview();
    popover.remove();
    clearTimeout(downloader.poll);
    clearTimeout(downloader.sitesPoll);
    downloader.poll = downloader.sitesPoll = 0;
    document.removeEventListener('mousedown', outside, true);
    anchor.setAttribute('aria-expanded', 'false');
    paintDownloadsButton(countKinds(downloader.items).video);
    anchor.focus({ preventScroll: true });
  };
  downloader.parts = buildDownloads(popover);
  elements.app.append(popover);
  anchor.setAttribute('aria-expanded', 'true');
  dropFrom(popover, anchor.getBoundingClientRect(), { fit: true });
  setTimeout(() => { if (popover.isConnected) document.addEventListener('mousedown', outside, true); }, 0);
  downloader.parts.search.focus({ preventScroll: true });
  readDownloadSettings().catch(() => {}).then(() => {
    if (!downloadsOpen()) return;
    downloader.parts.sort.value = downloader.sort;
    downloader.parts.sort._fancy.sync();
    loadDownloads();
  });
}

// A small square button with only an icon (its name for screen readers and as its tooltip).
function downloadsIconButton(icon, label, testid) {
  const button = makeElement('button', 'note-close downloads-icon', null, testid);
  button.type = 'button';
  button.title = label;
  button.setAttribute('aria-label', label);
  button.append(svgOf(ICON[icon]));
  return button;
}
// A labelled <select> (shown as the themed stand-in, fancySelect) with these [value, text] choices.
function downloadsSelect(label, testid, choices, value, onChange) {
  const field = makeElement('div', 'downloads-field', null, testid + '-field');
  const select = makeElement('select', 'downloads-select', null, testid);
  select.setAttribute('aria-label', label);
  for (const [optionValue, text] of choices) {
    const option = makeElement('option', '', text, testid + '-option');
    option.value = String(optionValue);
    select.append(option);
  }
  select.value = String(value);
  select.addEventListener('change', () => onChange(select.value));
  field.append(makeElement('span', 'downloads-label', label, testid + '-label'), select);
  return { field, select };
}

// The card's parts: its header, the search, the order and the filters, the kinds, notes, the list and the selection's bar.
function buildDownloads(popover) {
  const listView = makeElement('div', 'downloads-view', null, 'downloads-list-view');
  const head = makeElement('div', 'downloads-head', null, 'downloads-head');
  const heading = makeElement('h4', '', translate('downloadsHeading'), 'downloads-heading');
  heading.id = 'downloads-heading';
  const status = makeElement('span', 'downloads-status', null, 'downloads-status');
  status.setAttribute('role', 'status');
  const titles = makeElement('div', 'downloads-titles', null, 'downloads-titles');
  titles.append(heading, status);
  const deep = downloadsIconButton('radar', translate('downloadsDeep'), 'downloads-deep');
  deep.setAttribute('aria-haspopup', 'menu');
  deep.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) deepSearchMenu(deep); });
  const refresh = downloadsIconButton('reload', translate('downloadsRefresh'), 'downloads-refresh');
  refresh.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) loadDownloads(); });
  const more = downloadsIconButton('more', translate('downloadsMore'), 'downloads-more');
  more.setAttribute('aria-haspopup', 'menu');
  more.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) downloadsMenu(more); });
  const close = downloadsIconButton('close', translate('downloadsClose'), 'downloads-close');
  close.addEventListener('click', (event) => { event.stopPropagation(); popover.close(); });
  head.append(titles, deep, refresh, more, close);

  const tools = makeElement('div', 'downloads-tools', null, 'downloads-tools');
  const searchBox = makeElement('label', 'downloads-search', null, 'downloads-search-box');
  searchBox.append(svgOf(ICON.zoom));
  const search = makeElement('input', '', null, 'downloads-search');
  search.type = 'search';
  search.autocomplete = 'off';
  search.spellcheck = false;
  search.placeholder = translate('downloadsSearchPlaceholder');
  search.setAttribute('aria-label', translate('downloadsSearch'));
  search.setAttribute('aria-controls', 'downloads-list');
  search.setAttribute('aria-keyshortcuts', 'Control+F /');
  search.addEventListener('input', () => { downloader.query = search.value; renderDownloads(); });
  // A link pasted in the search: Enter looks for the media at it (a video's page, a playlist, a file).
  search.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    const url = linkIn(search.value);
    if (!url) return;
    event.preventDefault();
    lookupLink(url);
  });
  searchBox.append(search);
  const sort = makeElement('select', 'downloads-select', null, 'downloads-sort');
  sort.setAttribute('aria-label', translate('downloadsSort'));
  for (const order of SORT_ORDERS) {
    const option = makeElement('option', '', translate(DOWNLOAD_SORT_LABELS[order]), 'downloads-sort-option');
    option.value = order;
    sort.append(option);
  }
  sort.value = downloader.sort;
  sort.addEventListener('change', () => { downloader.sort = sort.value; saveDownloadSettings({}); renderDownloads(); });
  const filtersToggle = makeElement('button', 'chip downloads-filters-toggle', null, 'downloads-filters-toggle');
  filtersToggle.type = 'button';
  filtersToggle.setAttribute('aria-expanded', 'false');
  filtersToggle.setAttribute('aria-controls', 'downloads-filters');
  filtersToggle.append(svgOf(ICON.filter), makeElement('span', '', translate('downloadsFilters'), 'downloads-filters-label'), makeElement('span', 'count-badge', null, 'downloads-filters-count'));
  filtersToggle.addEventListener('click', (event) => {
    event.stopPropagation();
    if (!pointerAllowed()) return;
    downloader.filtersOpen = !downloader.filtersOpen;
    renderDownloads();
  });
  tools.append(searchBox, sort, filtersToggle);

  const filters = makeElement('div', 'downloads-filters', null, 'downloads-filters');
  filters.id = 'downloads-filters';
  filters.setAttribute('role', 'group');
  filters.setAttribute('aria-label', translate('downloadsFilters'));
  filters.hidden = true;
  const kinds = makeElement('div', 'downloads-kinds', null, 'downloads-kinds');
  kinds.setAttribute('role', 'group');
  kinds.setAttribute('aria-label', translate('downloadsKinds'));
  kinds.addEventListener('keydown', downloadsKindsKey);
  const notice = makeElement('div', 'downloads-notice', null, 'downloads-notice');
  notice.hidden = true;
  const list = makeElement('ul', 'downloads-list', null, 'downloads-list');
  list.id = 'downloads-list';
  list.setAttribute('aria-labelledby', 'downloads-heading');
  list.addEventListener('keydown', downloadsListKey);
  const empty = makeElement('div', 'downloads-empty', null, 'downloads-empty');
  empty.hidden = true;

  const foot = makeElement('div', 'downloads-foot', null, 'downloads-foot');
  const allBox = makeElement('label', 'check downloads-all', null, 'downloads-select-all-field');
  const all = makeElement('input', '', null, 'downloads-select-all');
  all.type = 'checkbox';
  all.addEventListener('change', () => {
    const shown = visibleDownloads().filter((item) => !isPlayerStream(item));
    if (all.checked) shown.forEach((item) => downloader.selected.add(item.key)); else downloader.selected.clear();
    renderDownloads();
  });
  allBox.append(all, makeElement('span', '', translate('downloadsSelectAll'), 'downloads-select-all-label'));
  const selection = makeElement('span', 'downloads-selection', null, 'downloads-selection');
  selection.setAttribute('aria-live', 'polite');
  const copy = makeElement('button', 'button quiet small', translate('downloadsCopyLinks'), 'downloads-copy');
  copy.type = 'button';
  copy.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) copyDownloadLinks(selectedDownloads()); });
  const options = makeElement('button', 'button small', translate('downloadsOptions'), 'downloads-options');
  options.type = 'button';
  options.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) openDownloadOptions(selectedDownloads()); });
  const download = makeElement('button', 'button primary small', null, 'downloads-download');
  download.type = 'button';
  download.setAttribute('aria-keyshortcuts', 'Control+Enter');
  download.addEventListener('click', (event) => {
    event.stopPropagation();
    if (!pointerAllowed()) return;
    const items = selectedDownloads();
    if (items.length) sendDownloads(items, DOWNLOAD_DEFAULTS, items.map((item) => item.name));
  });
  foot.append(allBox, selection, copy, options, download);
  listView.append(head, tools, kinds, filters, notice, list, empty, foot);
  popover.append(listView);
  fancySelect(sort, { inPop: true });
  return { popover, listView, status, deep, search, sort, filtersToggle, filters, kinds, notice, list, empty, all, selection, copy, options, download, optionsView: null, previewView: null };
}

async function loadDownloads() {
  if (!downloadsOpen()) return;
  downloader.loading = true;
  clearTimeout(downloader.sitesPoll);
  downloader.sitesPolls = 0;
  renderDownloads();
  const answer = await mediaFiles({ action: 'find', scan: true }).catch(() => null);
  if (!downloadsOpen()) return;
  downloader.loading = false;
  downloader.answer = answer && answer.ok ? answer : { ok: false, items: [], blocked: true, search: {}, recording: null };
  downloader.items = downloader.answer.items;
  if (downloader.answer.music && !downloader.kindChosen) downloader.kind = 'audio'; // (a music site's page opens on its songs)
  renderDownloads();
  probeDownloads();
  pollRecording();
  pollSites();
  runPendingLink();
}
// A link a right-click menu asked about ("Find media at this link"), looked up once the page's media is in the list.
function runPendingLink() {
  const url = downloader.pendingLink;
  downloader.pendingLink = '';
  if (url) lookupLink(url);
}

// While sites are still being asked about the page (a slow API), the list is asked for again: their rows join it as they come.
// The rows the page scan found stay (the background keeps only the ones it heard or was told of), unless a site's row is them.
function pollSites() {
  clearTimeout(downloader.sitesPoll);
  if (!downloadsOpen() || !downloader.answer || !downloader.answer.pending || downloader.sitesPolls >= SITES_POLL_MAX) return;
  downloader.sitesPoll = setTimeout(async () => {
    downloader.sitesPolls++;
    const fresh = await mediaFiles({ action: 'find', scan: false }).catch(() => null);
    if (!downloadsOpen() || !fresh || !fresh.ok || downloader.loading) return;
    const keys = new Set(fresh.items.map((item) => item.key));
    const siteUrls = new Set(fresh.items.filter(isSiteRow).map((item) => item.url));
    const scanned = downloader.items.filter((item) => !keys.has(item.key) && (item.sources || []).every((source) => source === 'page') && !siteUrls.has(item.url));
    downloader.items = [...fresh.items, ...scanned];
    downloader.answer = { ...downloader.answer, pending: fresh.pending, protected: fresh.protected };
    if (downloader.answer.music && !downloader.kindChosen) downloader.kind = 'audio';
    renderDownloads();
    probeDownloads();
    pollSites();
  }, SITES_POLL_MILLISECONDS);
}

// A link pasted in the search: what is at it joins the list (shown on its own, under "Found by: a link" when they all are).
async function lookupLink(url) {
  if (downloader.lookingUp || !downloadsOpen()) return;
  downloader.lookingUp = true;
  renderDownloads();
  const answer = await mediaFiles({ action: 'lookup', url }).catch(() => null);
  downloader.lookingUp = false;
  if (!downloadsOpen()) return;
  const items = (answer && answer.ok && answer.items) || [];
  if (!items.length) {
    renderDownloads();
    return toast(translate(answer && answer.protected ? 'downloadsLinkProtected' : 'downloadsLinkNothing'));
  }
  const keys = new Set(items.map((item) => item.key));
  downloader.items = [...items, ...downloader.items.filter((item) => !keys.has(item.key))];
  downloader.query = downloader.parts.search.value = '';
  downloader.filters = { ...emptyDownloadFilters(), source: items.every((item) => item.sources.includes('link')) ? 'link' : '' };
  if (!items.some((item) => item.kind === downloader.kind) && downloader.kind !== 'all') downloader.kind = items[0].kind;
  renderDownloads();
  probeDownloads();
  toast(translate('downloadsLinkFound', { count: items.length }));
}

// The header's ⋯: the selection (the ones not downloaded yet, the other way round), the list saved (a playlist, a table),
// the rows hidden brought back, the download manager page, and forgetting which files were downloaded (their marks).
function downloadsMenu(anchor) {
  const shown = visibleDownloads().filter((item) => !isPlayerStream(item));
  const listed = selectedDownloads().length ? selectedDownloads() : shown;
  const hidden = downloader.hidden.size;
  menu(anchor, menuGroups([
    { label: translate('downloadsSelectNew'), icon: 'check', disabled: !shown.some((item) => !item.downloaded), run: () => selectDownloads(shown.filter((item) => !item.downloaded)) },
    { label: translate('downloadsInvert'), icon: 'duplicate', hint: 'Control+I', disabled: !shown.length, run: invertDownloads },
  ], [
    { label: translate('downloadsSavePlaylist'), icon: 'mediaAudio', disabled: !listed.some((item) => /^https?:/i.test(chosenFile(item).url) && (item.kind === 'video' || item.kind === 'audio')), run: () => saveDownloadList(listed, 'm3u') },
    { label: translate('downloadsSaveTable'), icon: 'title', disabled: !listed.length, run: () => saveDownloadList(listed, 'csv') },
  ], [
    hidden > 0 && { label: translate('downloadsShowHidden', { count: hidden }), icon: 'reload', run: () => { downloader.hidden.clear(); renderDownloads(); } },
    { label: translate('downloadsManager'), icon: 'download', run: async () => {
      const answer = await mediaFiles({ action: 'manager' }).catch(() => null);
      if (answer && answer.ok) finish('switch'); else toast(translate('actionFailed'));
    } },
    { label: translate('downloadsForget'), icon: 'eraser', run: async () => {
      const answer = await mediaFiles({ action: 'forget-downloaded' }).catch(() => null);
      if (!answer || !answer.ok) return toast(translate('actionFailed'));
      for (const item of downloader.items) delete item.downloaded;
      renderDownloads();
      toast(translate('downloadsForgotten'));
    } },
  ]), { keepPops: true });
}
// Exactly these rows ticked.
function selectDownloads(items) {
  downloader.selected = new Set(items.map((item) => item.key));
  renderDownloads();
}
function invertDownloads() {
  selectDownloads(visibleDownloads().filter((item) => !isPlayerStream(item) && !downloader.selected.has(item.key)));
}
// The rows (the ticked ones, else all shown) saved as a playlist players open (.m3u: VLC, mpv, foobar2000…) or a table (.csv).
function saveDownloadList(items, format) {
  const files = items.map((item) => ({ ...chosenFile(item), name: item.name, duration: item.duration }));
  const text = format === 'm3u' ? playlistText(files) : csvText(files);
  let host = '';
  try { host = new URL((downloader.answer && downloader.answer.url) || '').hostname.replace(/^www\./, ''); } catch {}
  const name = `${safeFileName(host || 'media')}.${format}`;
  saveFile(new Blob([format === 'csv' ? '\ufeff' + text : text], { type: format === 'm3u' ? 'audio/x-mpegurl' : 'text/csv' }), name); // (the mark: Excel reads it as UTF-8)
  toast(translate('downloadsListSaved', { name }));
}
// Hiding rows for as long as the card is open (Delete), with Undo.
function hideDownloads(items) {
  if (!items.length) return;
  const rows = [...downloader.parts.list.children], at = rows.findIndex((row) => row.dataset.key === items[0].key);
  const hadFocus = downloader.parts.popover.contains(document.activeElement) && !downloader.parts.search.matches(':focus');
  for (const item of items) { downloader.hidden.add(item.key); downloader.selected.delete(item.key); }
  renderDownloads();
  // The focus on the row that took its place (else the one before it), not back at the search.
  const next = at >= 0 && hadFocus ? downloader.parts.list.children[Math.min(at, downloader.parts.list.children.length - 1)] : null;
  if (next) (next.querySelector('input:not(:disabled)') || next.querySelector('button')).focus({ preventScroll: true });
  toast(translate('downloadsHid', { count: items.length }), null, { label: translate('undo'), run: () => {
    for (const item of items) downloader.hidden.delete(item.key);
    renderDownloads();
  } });
}

// The sizes, lengths and qualities the list doesn't know yet, asked of the servers: what is shown first, first.
async function probeDownloads() {
  const order = (item) => (item.kind === downloader.kind ? 0 : 1 + MEDIA_KINDS.indexOf(item.kind));
  const wanted = downloader.items
    .filter((item) => !downloader.probed.has(item.key) && !isPlayerStream(item) && !isResolved(item) && /^https?:/i.test(item.url) && (isStream(item.format) ? !item.variants : !(item.size > 0)))
    .sort((first, second) => order(first) - order(second)).slice(0, DOWNLOAD_PROBE_MAX);
  for (let start = 0; start < wanted.length; start += LIMITS.MEDIA_PROBE_MAX) {
    const batch = wanted.slice(start, start + LIMITS.MEDIA_PROBE_MAX);
    for (const item of batch) { downloader.probing.add(item.key); downloader.probed.add(item.key); }
    renderDownloads();
    const answer = await mediaFiles({ action: 'probe', items: batch.map(({ key, url, format }) => ({ key, url, format })) }).catch(() => null);
    for (const item of batch) downloader.probing.delete(item.key);
    if (!downloadsOpen()) return;
    for (const { key, ...result } of (answer && answer.results) || []) {
      const item = downloader.items.find((entry) => entry.key === key);
      if (item) Object.assign(item, result);
    }
    renderDownloads();
  }
}

// While the page records what plays, how far it has got (the note at the top follows it).
function pollRecording() {
  clearTimeout(downloader.poll);
  const answer = downloader.answer;
  if (!downloadsOpen() || !answer || !answer.search || !answer.search.record) return;
  downloader.poll = setTimeout(async () => {
    const fresh = await mediaFiles({ action: 'find', scan: false }).catch(() => null);
    if (!downloadsOpen() || !fresh || !fresh.ok) return;
    downloader.answer = { ...downloader.answer, recording: fresh.recording, search: fresh.search };
    renderDownloadsNotice();
    pollRecording();
  }, RECORDING_POLL_MILLISECONDS);
}

function visibleDownloads() {
  const { kind, query, filters } = downloader;
  const shown = filterMedia(downloader.items.filter((item) => !downloader.hidden.has(item.key)), {
    kinds: kind === 'all' ? null : new Set([kind]), query, formats: filters.format ? new Set([filters.format]) : null,
    minSize: filters.minSize, minHeight: filters.minHeight, minDuration: filters.minDuration, sources: filters.source ? new Set([filters.source]) : null,
    providers: filters.site ? new Set([filters.site]) : null, hideDownloaded: filters.notDownloaded, bestOnly: filters.best,
  });
  return sortMedia(shown, downloader.sort, uiLang());
}
const selectedDownloads = () => visibleDownloads().filter((item) => downloader.selected.has(item.key));
const activeFilters = () => Object.keys(emptyDownloadFilters()).filter((name) => downloader.filters[name]).length;
function clearDownloadFilters() {
  downloader.filters = emptyDownloadFilters();
  downloader.query = downloader.parts.search.value = '';
  renderDownloads();
}

function renderDownloads() {
  if (!downloadsOpen()) return;
  const parts = downloader.parts, items = downloader.items, counts = countKinds(items);
  // The kinds, each with how many there are (any can be picked: one with none says so).
  const focusedKind = parts.kinds.contains(document.activeElement) ? document.activeElement.dataset.kind : null;
  parts.kinds.replaceChildren(...DOWNLOAD_KINDS.map((kind) => {
    const count = kind === 'all' ? items.length : counts[kind];
    const chip = makeElement('button', 'chip', null, 'downloads-kind');
    chip.type = 'button';
    chip.dataset.kind = kind;
    chip.setAttribute('aria-pressed', String(downloader.kind === kind));
    chip.setAttribute('aria-label', translate('chipAria', { name: translate(DOWNLOAD_KIND_LABELS[kind]), count }));
    if (kind !== 'all') chip.append(svgOf(ICON[DOWNLOAD_KIND_ICONS[kind]]));
    chip.append(makeElement('span', '', translate(DOWNLOAD_KIND_LABELS[kind]), 'downloads-kind-label'), makeElement('span', 'count-badge', String(count), 'downloads-kind-count'));
    chip.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) { downloader.kind = kind; downloader.kindChosen = true; renderDownloads(); } });
    return chip;
  }));
  if (focusedKind) { const chip = parts.kinds.querySelector(`[data-kind="${focusedKind}"]`); if (chip) chip.focus({ preventScroll: true }); }
  renderDownloadFilters();
  renderDownloadsNotice();
  const shown = visibleDownloads();
  const shownKeys = new Set(shown.map((item) => item.key));
  for (const key of downloader.selected) if (!shownKeys.has(key)) downloader.selected.delete(key); // (what the list hides isn't downloaded)
  // The rows: one drawn before is kept while nothing it shows changed (its picture isn't loaded again, the focus stays on it).
  const focused = parts.list.contains(document.activeElement) ? { key: document.activeElement.closest('.downloads-row').dataset.key, testid: document.activeElement.dataset.testid } : null;
  const rows = shown.map((item, index) => downloadRow(item, index));
  const current = [...parts.list.children];
  if (current.length !== rows.length || rows.some((row, index) => current[index] !== row)) parts.list.replaceChildren(...rows);
  for (const key of downloader.rows.keys()) if (!shownKeys.has(key)) downloader.rows.delete(key);
  if (focused && !parts.list.contains(document.activeElement)) {
    const row = rows.find((element) => element.dataset.key === focused.key);
    const control = row && (row.querySelector(`[data-testid="${focused.testid}"]`) || row.querySelector('input'));
    (control || parts.search).focus({ preventScroll: true });
  }
  const busy = downloader.loading || downloader.lookingUp;
  parts.list.setAttribute('aria-busy', String(busy));
  // The count, said as it changes (and that more may come while sites or a link are still being asked).
  const status = downloader.loading ? translate('downloadsLooking') : downloader.lookingUp ? translate('downloadsLookingLink')
    : downloader.answer && downloader.answer.pending ? translate('downloadsShownLooking', { shown: shown.length, total: items.length })
      : translate('downloadsShown', { shown: shown.length, total: items.length });
  if (parts.status.textContent !== status) parts.status.textContent = status;
  renderDownloadsEmpty(shown);
  renderDownloadsFoot(shown);
}

function renderDownloadFilters() {
  const parts = downloader.parts, filters = downloader.filters;
  const count = activeFilters();
  parts.filtersToggle.setAttribute('aria-expanded', String(downloader.filtersOpen));
  parts.filtersToggle.classList.toggle('active', count > 0);
  parts.filtersToggle.setAttribute('aria-label', count ? translate('chipAria', { name: translate('downloadsFilters'), count }) : translate('downloadsFilters'));
  const badge = parts.filtersToggle.querySelector('.count-badge');
  badge.textContent = String(count);
  badge.hidden = !count;
  parts.filters.hidden = !downloader.filtersOpen;
  if (!downloader.filtersOpen) return parts.filters.replaceChildren();
  const focused = parts.filters.contains(document.activeElement) ? document.activeElement.dataset.testid : null;
  const formats = [...new Set(downloader.items.filter((item) => downloader.kind === 'all' || item.kind === downloader.kind).map((item) => item.format))].sort();
  if (filters.format && !formats.includes(filters.format)) formats.unshift(filters.format);
  const set = (name, value) => { downloader.filters[name] = value; renderDownloads(); };
  const sites = [...new Set(downloader.items.filter((item) => item.provider && (downloader.kind === 'all' || item.kind === downloader.kind)).map((item) => item.provider))]
    .sort((first, second) => siteName(first).localeCompare(siteName(second), uiLang()));
  if (filters.site && !sites.includes(filters.site)) sites.unshift(filters.site);
  const fields = [
    downloadsSelect(translate('downloadsFilterFormat'), 'downloads-filter-format', [['', translate('downloadsAny')], ...formats.map((format) => [format, format === 'mse' ? translate('downloadsFormatPlayer') : format.toUpperCase()])], filters.format, (value) => set('format', value)),
    downloadsSelect(translate('downloadsFilterSize'), 'downloads-filter-size', DOWNLOAD_MINIMUM_SIZES.map((size) => [size, size ? translate('downloadsAtLeast', { value: formatBytes(size, uiLang()) }) : translate('downloadsAny')]), filters.minSize, (value) => set('minSize', Number(value))),
    downloadsSelect(translate('downloadsFilterQuality'), 'downloads-filter-quality', DOWNLOAD_MINIMUM_HEIGHTS.map((height) => [height, height ? translate('downloadsAtLeast', { value: `${height}p` }) : translate('downloadsAny')]), filters.minHeight, (value) => set('minHeight', Number(value))),
    downloadsSelect(translate('downloadsFilterLength'), 'downloads-filter-length', DOWNLOAD_MINIMUM_LENGTHS.map((seconds) => [seconds, seconds ? translate('downloadsAtLeast', { value: lengthText(seconds) }) : translate('downloadsAny')]), filters.minDuration, (value) => set('minDuration', Number(value))),
    downloadsSelect(translate('downloadsFilterSource'), 'downloads-filter-source', [['', translate('downloadsAny')], ...Object.entries(DOWNLOAD_SOURCE_LABELS).map(([source, label]) => [source, translate(label)])], filters.source, (value) => set('source', value)),
    sites.length > 0 && downloadsSelect(translate('downloadsFilterSite'), 'downloads-filter-site', [['', translate('downloadsAny')], ...sites.map((provider) => [provider, siteName(provider)])], filters.site, (value) => set('site', value)),
  ].filter(Boolean);
  const toggle = (label, testid, name) => {
    const field = makeElement('label', 'check downloads-toggle', null, testid + '-field');
    const box = makeElement('input', '', null, testid);
    box.type = 'checkbox';
    box.checked = !!filters[name];
    box.addEventListener('change', () => set(name, box.checked));
    field.append(box, makeElement('span', '', label, testid + '-label'));
    return field;
  };
  const toggles = makeElement('div', 'downloads-filter-toggles', null, 'downloads-filter-toggles');
  toggles.append(toggle(translate('downloadsBestOnly'), 'downloads-filter-best', 'best'), toggle(translate('downloadsHideDownloaded'), 'downloads-filter-new', 'notDownloaded'));
  const clear = makeElement('button', 'button quiet small', translate('downloadsClearFilters'), 'downloads-filters-clear');
  clear.type = 'button';
  clear.disabled = !count;
  clear.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) { downloader.filters = emptyDownloadFilters(); renderDownloads(); } });
  toggles.append(clear);
  parts.filters.replaceChildren(...fields.map((entry) => entry.field), toggles);
  for (const entry of fields) fancySelect(entry.select, { inPop: true });
  if (focused) { const control = parts.filters.querySelector(`[data-testid="${focused}"]`); if (control) control.focus({ preventScroll: true }); }
}

// The note at the top: a page that can't be searched, a recording going on (with its buttons), Deep search left on.
function renderDownloadsNotice() {
  const parts = downloader.parts, answer = downloader.answer;
  const notice = parts.notice;
  const focused = notice.contains(document.activeElement) ? document.activeElement.dataset.testid : null;
  const children = [];
  if (answer && answer.search && answer.search.record) {
    const recording = answer.recording || { tracks: 0, bytes: 0, seconds: 0 };
    children.push(makeElement('span', 'downloads-notice-text', recording.tracks
      ? translate('downloadsRecording', { size: formatBytes(recording.bytes, uiLang()), time: formatDuration(recording.seconds) })
      : translate('downloadsRecordingWaiting'), 'downloads-recording-status'));
    const speed = downloadsSelect(translate('downloadsRecordingSpeed'), 'downloads-recording-speed', RECORD_SPEEDS.map((rate) => [rate, `${rate}×`]), downloader.recordSpeed || 1, (value) => {
      downloader.recordSpeed = Number(value);
      mediaFiles({ action: 'recorder', mode: 'speed', value: Number(value) }).catch(() => {});
    });
    const save = makeElement('button', 'button primary small', translate('downloadsRecordingSave'), 'downloads-recording-save');
    save.type = 'button';
    save.disabled = !recording.tracks;
    save.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) recorder('save'); });
    const discard = makeElement('button', 'button quiet small', translate('downloadsRecordingDiscard'), 'downloads-recording-discard');
    discard.type = 'button';
    discard.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) recorder('stop'); });
    children.push(speed.field, discard, save);
    notice.replaceChildren(...children);
    fancySelect(speed.select, { inPop: true });
  } else if (answer && answer.search && answer.search.deep) {
    const off = makeElement('button', 'button quiet small', translate('downloadsDeepOff'), 'downloads-deep-off');
    off.type = 'button';
    off.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) deepSearch('stop'); });
    notice.replaceChildren(makeElement('span', 'downloads-notice-text', translate('downloadsDeepOn'), 'downloads-deep-status'), off);
  } else if (answer && answer.blocked && answer.items.length) {
    notice.replaceChildren(makeElement('span', 'downloads-notice-text', translate('downloadsPartlyBlocked'), 'downloads-blocked'));
  } else notice.replaceChildren();
  // Sites whose media is DRM-only (Spotify, Deezer, a streaming service): said, with where its songs were found instead.
  const providers = (answer && answer.protected) || [];
  if (providers.length) {
    const sites = new Intl.ListFormat(uiLang(), { type: 'conjunction' }).format(providers.map(siteName));
    const matched = downloader.items.some((item) => item.match);
    notice.prepend(makeElement('span', 'downloads-notice-text wide', translate(matched ? 'downloadsProtectedMatched' : 'downloadsProtectedSites', { sites }), 'downloads-protected'));
  }
  notice.hidden = !notice.children.length;
  if (focused) { const control = notice.querySelector(`[data-testid="${focused}"]`); (control || parts.search).focus({ preventScroll: true }); }
}

function renderDownloadsEmpty(shown) {
  const parts = downloader.parts, answer = downloader.answer;
  parts.empty.hidden = shown.length > 0;
  if (shown.length) return;
  const focused = parts.empty.contains(document.activeElement) ? document.activeElement.dataset.testid : null;
  const children = [];
  const action = (label, testid, run) => {
    const button = makeElement('button', 'button small', label, testid);
    button.type = 'button';
    button.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) run(); });
    return button;
  };
  const link = linkIn(downloader.query);
  if (downloader.loading) children.push(makeElement('p', '', translate('downloadsLooking'), 'downloads-empty-text'));
  else if (downloader.lookingUp) children.push(makeElement('p', '', translate('downloadsLookingLink'), 'downloads-empty-text'));
  else if (link) {
    children.push(makeElement('p', '', translate('downloadsLinkPrompt'), 'downloads-empty-text'), action(translate('downloadsLinkFind'), 'downloads-empty-link', () => lookupLink(link)));
  } else if (!downloader.items.length) {
    children.push(makeElement('p', '', translate(answer && answer.blocked ? 'downloadsBlocked' : 'downloadsNone'), 'downloads-empty-text'));
    if (answer && !answer.blocked && !(answer.search && answer.search.deep)) children.push(action(translate('downloadsDeepTry'), 'downloads-empty-deep', () => deepSearch('deep')));
  } else {
    const filtered = activeFilters() || downloader.query.trim();
    children.push(makeElement('p', '', filtered ? translate('downloadsNoMatch') : translate('downloadsNoKind'), 'downloads-empty-text'));
    const buttons = makeElement('div', 'downloads-empty-buttons', null, 'downloads-empty-buttons');
    if (downloader.kind !== 'all') buttons.append(action(translate('downloadsShowAllKinds'), 'downloads-empty-all', () => { downloader.kind = 'all'; downloader.kindChosen = true; renderDownloads(); }));
    if (filtered) buttons.append(action(translate('downloadsClearFilters'), 'downloads-empty-clear', clearDownloadFilters));
    children.push(buttons);
  }
  parts.empty.replaceChildren(...children);
  if (focused) { const control = parts.empty.querySelector(`[data-testid="${focused}"]`); (control || parts.search).focus({ preventScroll: true }); }
}

function renderDownloadsFoot(shown) {
  const parts = downloader.parts;
  const selectable = shown.filter((item) => !isPlayerStream(item));
  const selected = shown.filter((item) => downloader.selected.has(item.key));
  parts.all.checked = selectable.length > 0 && selected.length === selectable.length;
  parts.all.indeterminate = selected.length > 0 && selected.length < selectable.length;
  parts.all.disabled = !selectable.length;
  const size = selected.reduce((sum, item) => sum + shownSize(item), 0);
  const text = [translate('downloadsSelected', { count: selected.length }), size ? formatBytes(size, uiLang()) : ''].filter(Boolean).join(' · ');
  if (parts.selection.textContent !== text) parts.selection.textContent = text;
  for (const button of [parts.copy, parts.options, parts.download]) button.disabled = !selected.length;
  parts.download.textContent = selected.length ? translate('downloadsDownloadCount', { count: selected.length }) : translate('downloadsDownload');
}

// One row: a tick, the picture (or the kind's icon), the name, then format · quality · length · size and what to know (a
// live stream, DRM, no sound); its Download button (Record, for a player's stream) and its ⋯ menu. A press on the row ticks it.
function downloadRow(item, index) {
  const variant = shownVariant(item);
  const file = chosenFile(item);
  const signature = JSON.stringify([item.name, file.format, file.url, item.quality, file.codec, item.duration, sizeText(item), item.thumbnail, item.live, item.protected, file.videoOnly,
    variant && variant.height, (item.variants || []).length, item.downloaded, item.automatic, !!item.match, item.playlist && item.playlist.index]);
  const kept = downloader.rows.get(item.key);
  if (kept && kept.signature === signature) {
    kept.row.querySelector('input').checked = downloader.selected.has(item.key);
    return kept.row;
  }
  const row = makeElement('li', 'downloads-row', null, 'downloads-row');
  row.dataset.key = item.key;
  const id = `downloads-row-${downloader.rows.size}-${index}`;
  const pick = makeElement('label', 'check downloads-pick', null, 'downloads-row-pick');
  const tick = makeElement('input', 'downloads-check', null, 'downloads-row-check');
  tick.type = 'checkbox';
  tick.checked = downloader.selected.has(item.key);
  tick.disabled = isPlayerStream(item);
  tick.setAttribute('aria-labelledby', id + '-name');
  tick.setAttribute('aria-describedby', id + '-meta');
  tick.addEventListener('click', (event) => {
    event.stopPropagation();
    tickDownloads(item, tick.checked, event.shiftKey);
  });
  const picture = makeElement('span', 'downloads-thumb', null, 'downloads-row-thumb');
  picture.append(svgOf(ICON[DOWNLOAD_KIND_ICONS[item.kind]] || ICON.mediaVideo));
  const source = item.kind === 'image' ? item.url : item.thumbnail;
  if (source && /^(https?:|data:image\/)/i.test(source)) {
    const image = makeElement('img', '', null, 'downloads-row-image');
    image.alt = '';
    image.loading = 'lazy';
    image.decoding = 'async';
    image.addEventListener('error', () => image.remove());
    image.src = source;
    picture.append(image);
  }
  const text = makeElement('span', 'downloads-text', null, 'downloads-row-text');
  const name = makeElement('span', 'downloads-name', item.name + (isPlayerStream(item) ? '' : '.' + extensionFor(file)), 'downloads-row-name');
  name.id = id + '-name';
  name.title = name.textContent;
  const meta = makeElement('span', 'downloads-meta', null, 'downloads-row-meta');
  meta.id = id + '-meta';
  const format = isPlayerStream(item) ? translate('downloadsFormatPlayer') : String(file.format || '').toUpperCase();
  const quality = variant ? variantLabel({ ...variant, size: 0 }) : [item.quality, item.codec].filter(Boolean).join(' · ');
  meta.append(makeElement('span', '', [format, quality, item.duration > 0 ? formatDuration(item.duration) : '', sizeText(item)].filter(Boolean).join(' · '), 'downloads-row-details'));
  const badges = [
    [item.downloaded, translate('downloadsBadgeDownloaded'), ' done'], [item.playlist, item.playlist && translate('downloadsBadgePlaylist', { index: item.playlist.index })],
    [item.match, translate('downloadsBadgeMatched')], [item.automatic, translate('downloadsBadgeAutomatic')], [item.live, translate('downloadsBadgeLive')],
    [item.protected, translate('downloadsBadgeProtected'), ' warning'], [file.videoOnly, translate('downloadsBadgeNoSound')], [isPlayerStream(item), translate('downloadsBadgeRecord')],
  ];
  for (const [shown, label, warning = ''] of badges) if (shown) meta.append(makeElement('span', 'downloads-badge' + warning, label, 'downloads-row-badge'));
  text.append(name, meta);
  pick.append(tick, picture, text);
  const download = downloadsIconButton(isPlayerStream(item) ? 'record' : 'download', translate(isPlayerStream(item) ? 'downloadsRecordName' : 'downloadsDownloadName', { name: item.name }), 'downloads-row-download');
  download.classList.add('downloads-row-button');
  download.addEventListener('click', (event) => {
    event.stopPropagation();
    if (!pointerAllowed()) return;
    if (isPlayerStream(item)) deepSearch('record'); else sendDownloads([item], DOWNLOAD_DEFAULTS, [item.name]);
  });
  const more = downloadsIconButton('more', translate('downloadsMoreName', { name: item.name }), 'downloads-row-more');
  more.classList.add('downloads-row-button');
  more.setAttribute('aria-haspopup', 'menu');
  more.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) downloadRowMenu(more, item); });
  // A right-click: its ⋯ menu, at the pointer.
  row.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (!pointerAllowed() || (menuKeyAt && performance.now() - menuKeyAt < 1000)) return;
    downloadRowMenu(more, item, { x: event.clientX, y: event.clientY });
  });
  // Dragged out: a file onto the desktop or a folder (Chrome), its link into anything else.
  if (/^https?:/i.test(file.url) && !isPlayerStream(item) && !isResolved(item)) {
    row.draggable = true;
    row.addEventListener('dragstart', (event) => {
      const mime = { video: 'video', audio: 'audio', image: 'image' }[item.kind] ? `${item.kind}/${extensionFor(file)}` : 'application/octet-stream';
      event.dataTransfer.effectAllowed = 'copyLink';
      event.dataTransfer.setData('DownloadURL', `${mime}:${safeFileName(item.name)}.${extensionFor(file)}:${file.url}`);
      event.dataTransfer.setData('text/uri-list', file.url);
      event.dataTransfer.setData('text/plain', file.url);
    });
  }
  row.append(pick, download, more);
  downloader.rows.set(item.key, { signature, row });
  return row;
}

// Ticking a row; with Shift, every row from the one ticked last to this one, the same way.
function tickDownloads(item, on, range) {
  const shown = visibleDownloads().filter((entry) => !isPlayerStream(entry));
  const from = range && downloader.lastTicked ? shown.findIndex((entry) => entry.key === downloader.lastTicked) : -1;
  const to = shown.findIndex((entry) => entry.key === item.key);
  const span = from >= 0 && to >= 0 ? shown.slice(Math.min(from, to), Math.max(from, to) + 1) : [item];
  for (const entry of span) if (on) downloader.selected.add(entry.key); else downloader.selected.delete(entry.key);
  downloader.lastTicked = item.key;
  renderDownloads();
}

function downloadRowMenu(anchor, item, at = null) {
  const variants = Array.isArray(item.variants) ? item.variants : [];
  const chosen = shownVariant(item);
  const file = chosenFile(item);
  const web = /^https?:/i.test(file.url);
  const picture = item.kind !== 'image' && /^https?:/i.test(item.thumbnail || '');
  const commands = isPlayerStream(item) ? [] : DOWNLOAD_COMMANDS.filter((tool) => commandFor(file, tool));
  const sameFormat = isPlayerStream(item) ? [] : visibleDownloads().filter((entry) => !isPlayerStream(entry) && entry.format === item.format);
  menu(anchor, menuGroups([
    isPlayerStream(item)
      ? { label: translate('downloadsRecord'), icon: 'record', run: () => deepSearch('record') }
      : { label: translate('downloadsWithOptions'), icon: 'gear', run: () => openDownloadOptions([item], anchor) },
    canPreview(file) && { label: translate('downloadsPreview'), icon: 'play', run: () => openDownloadPreview(item, anchor) },
    variants.length > 1 && {
      label: translate('downloadsQuality'), icon: 'sort',
      submenu: () => variants.map((variant, index) => ({ label: variantLabel(variant), on: chosen ? chosen === variant : index === 0, run: () => { downloader.variants.set(item.key, variant); renderDownloads(); } })),
    },
    picture && { label: translate('downloadsPicture'), icon: 'mediaImage', run: () => downloadPicture(item) },
  ], [
    !isPlayerStream(item) && { label: translate('copyLink'), icon: 'link', run: () => copyDownloadLinks([item]) },
    { label: translate('copyTitle'), icon: 'title', run: () => copyDownloadName(item) },
    commands.length > 0 && {
      label: translate('downloadsCopyCommand'), icon: 'keyboard',
      submenu: () => commands.map((tool) => ({ label: translate('downloadsCommandFor', { tool }), run: () => copyCommand(file, tool) })),
    },
    web && { label: translate('downloadsOpen'), icon: 'goto', run: () => openUrl(file.url) },
  ], [
    sameFormat.length > 1 && { label: translate('downloadsSelectFormat', { format: String(item.format).toUpperCase() }), icon: 'check', run: () => selectDownloads(sameFormat) },
    { label: translate('downloadsHide'), icon: 'close', hint: 'Delete', run: () => hideDownloads([item]) },
  ]), { keepPops: true, ...(at ? { at } : {}) });
}
async function copyDownloadName(item) {
  const copied = await copyText(item.title || item.name);
  toast(copied ? translate('copiedTitle', { count: 1 }) : translate('actionFailed'));
  if (downloadsOpen()) downloader.parts.search.focus({ preventScroll: true });
}

async function copyDownloadLinks(items) {
  if (!items.length) return;
  const copied = await copyText(items.map((item) => chosenFile(item).url).join('\n'));
  toast(copied ? translate('downloadsLinksCopied', { count: items.length }) : translate('actionFailed'));
  if (downloadsOpen()) downloader.parts.search.focus({ preventScroll: true }); // (copyText may have taken it)
}

// ---- a row's command for a tool run in a terminal (yt-dlp, ffmpeg, curl), as those tools' own guides write them.
const shellQuote = (value) => `'${String(value).replace(/'/g, `'\\''`)}'`;
// "83", "1:23", "1:02:03.5" as seconds (NaN when it is none of those).
function parseTime(text) {
  const value = String(text).trim().replace(',', '.');
  if (!/^\d+(?::[0-5]?\d){0,2}(?:\.\d+)?$/.test(value)) return NaN;
  return value.split(':').reduce((total, part) => total * 60 + Number(part), 0);
}
const PREVIEW_FORMATS = new Set(['mp4', 'm4v', 'webm', 'ogv', 'mov', 'mp3', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'wav', 'flac', 'weba', 'jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'svg', 'bmp']);
// What the tools fetch: a site's page (yt-dlp finds the best file itself), a song by its name, else the file.
function commandFor(file, tool) {
  const referer = (file.headers && file.headers.Referer) || (downloader.answer && downloader.answer.url) || '';
  const output = `${safeFileName(file.name || 'media')}.${extensionFor(file)}`;
  const youtubeId = file.provider === 'youtube' && /^youtube:([\w-]{11}):/.exec(file.key || '');
  if (tool === 'yt-dlp') {
    if (file.match) return `yt-dlp -f ba -o ${shellQuote(output)} ${shellQuote(`ytsearch1:${[file.match.artists.join(', '), file.match.title].filter(Boolean).join(' - ')}`)}`;
    if (youtubeId || file.resolve) {
      const page = youtubeId ? `https://www.youtube.com/watch?v=${youtubeId[1]}` : file.url;
      const format = file.kind === 'audio' ? 'ba' : file.height ? `bv*[height<=${file.height}]+ba/b[height<=${file.height}]` : 'bv*+ba/b';
      return `yt-dlp -f ${shellQuote(format)} -o ${shellQuote(`${safeFileName(file.name || 'media')}.%(ext)s`)} ${shellQuote(page)}`;
    }
    if (file.audio || file.kind === 'subtitle' || file.kind === 'image') return '';
    return ['yt-dlp', ...(referer ? ['--referer', shellQuote(referer)] : []), '-o', shellQuote(output), shellQuote(file.url)].join(' ');
  }
  if (file.match || file.resolve || !/^https?:/i.test(file.url)) return '';
  if (tool === 'ffmpeg') {
    if (file.kind !== 'video' && file.kind !== 'audio') return '';
    const input = (url) => [...(referer ? ['-headers', shellQuote(`Referer: ${referer}\r\n`)] : []), '-i', shellQuote(url)];
    return ['ffmpeg', ...input(file.url), ...(file.audio ? input(file.audio.url) : []), '-c', 'copy', shellQuote(output)].join(' ');
  }
  if (isStream(file.format) || file.audio) return ''; // (curl fetches one file)
  return ['curl', '-L', ...(referer ? ['-e', shellQuote(referer)] : []), '-o', shellQuote(output), shellQuote(file.url)].join(' ');
}
async function copyCommand(file, tool) {
  const copied = await copyText(commandFor(file, tool));
  toast(copied ? translate('downloadsCommandCopied', { tool }) : translate('actionFailed'));
  if (downloadsOpen()) downloader.parts.search.focus({ preventScroll: true });
}

// A video's picture (its poster), saved like a row of its own, named after the video.
function downloadPicture(item) {
  const format = extensionOf(item.thumbnail) || 'jpg';
  sendDownloads([{ key: `${item.key}:picture`, url: item.thumbnail, kind: 'image', format, name: item.name }], DOWNLOAD_DEFAULTS, [item.name]);
}

// The subtitles that go with a site's video: the rows of the same video (`provider:id:subtitle:…`) in this language
// ('en', or 'en:auto' for the ones made automatically).
function subtitlesFor(item, language) {
  if (!language || item.kind !== 'video' || !item.provider) return [];
  const prefix = `${String(item.key).split(':').slice(0, 2).join(':')}:subtitle:`;
  return downloader.items.filter((row) => row.kind === 'subtitle' && String(row.key).startsWith(prefix) && subtitleValue(row) === language).slice(0, 1);
}
const subtitleValue = (row) => `${row.quality || ''}${row.automatic ? ':auto' : ''}`;

// ---- Preview: the file played (or shown) in the card before it is downloaded; a video whose sound is a file of its own
// plays that alongside. Back, Esc or Close returns to the row's ⋯.
const canPreview = (file) => /^https?:/i.test(file.url) && !file.match && !file.resolve && PREVIEW_FORMATS.has(file.format) && file.kind !== 'subtitle';
function openDownloadPreview(item, from = document.activeElement) {
  if (!downloadsOpen()) return;
  closeDownloadPreview(false);
  const parts = downloader.parts, file = chosenFile(item);
  const view = makeElement('div', 'downloads-view downloads-preview-view', null, 'downloads-preview-view');
  const head = makeElement('div', 'downloads-head', null, 'downloads-preview-head');
  const back = downloadsIconButton('back', translate('back'), 'downloads-preview-back');
  back.addEventListener('click', (event) => { event.stopPropagation(); closeDownloadPreview(); });
  const titles = makeElement('div', 'downloads-titles', null, 'downloads-preview-titles');
  const heading = makeElement('h4', '', item.title || item.name, 'downloads-preview-heading');
  heading.id = 'downloads-preview-heading';
  const facts = [file.format.toUpperCase(), file.height ? `${file.height}p` : '', item.duration ? formatDuration(item.duration) : '', shownSize(item) ? formatBytes(shownSize(item), uiLang()) : ''];
  titles.append(heading, makeElement('span', 'downloads-status', facts.filter(Boolean).join(' · '), 'downloads-preview-facts'));
  head.append(back, titles);
  const stage = makeElement('div', 'downloads-preview-stage', null, 'downloads-preview-stage');
  const failed = makeElement('p', 'downloads-preview-error', translate('downloadsPreviewFailed'), 'downloads-preview-error');
  failed.setAttribute('role', 'alert');
  failed.hidden = true;
  const fail = () => { failed.hidden = false; };
  const tag = item.kind === 'image' ? 'img' : item.kind === 'audio' ? 'audio' : 'video';
  const media = makeElement(tag, 'downloads-preview-media', null, 'downloads-preview-media');
  media.setAttribute('aria-labelledby', 'downloads-preview-heading');
  media.addEventListener('error', fail);
  if (tag === 'img') { media.alt = item.title || item.name; media.src = file.url; }
  else {
    Object.assign(media, { controls: true, preload: 'metadata', playsInline: true, tabIndex: 0 });
    if (tag === 'video' && /^https?:/i.test(item.thumbnail || '')) media.poster = item.thumbnail;
    media.src = file.url;
  }
  stage.append(media);
  if (tag === 'video' && file.audio) {
    const sound = makeElement('audio', '', null, 'downloads-preview-sound');
    sound.preload = 'metadata';
    sound.src = file.audio.url;
    sound.addEventListener('error', fail);
    const follow = () => { if (Math.abs(sound.currentTime - media.currentTime) > 0.3) sound.currentTime = media.currentTime; };
    media.addEventListener('play', () => { follow(); sound.play().catch(() => {}); });
    media.addEventListener('pause', () => sound.pause());
    media.addEventListener('waiting', () => sound.pause());
    media.addEventListener('playing', () => { follow(); sound.play().catch(() => {}); });
    media.addEventListener('seeked', follow);
    media.addEventListener('ratechange', () => { sound.playbackRate = media.playbackRate; });
    media.addEventListener('volumechange', () => { sound.volume = media.volume; sound.muted = media.muted; });
    stage.append(sound);
  }
  stage.append(failed);
  const foot = makeElement('div', 'downloads-foot', null, 'downloads-preview-foot');
  const close = makeElement('button', 'button small', translate('done'), 'downloads-preview-close');
  close.type = 'button';
  close.addEventListener('click', (event) => { event.stopPropagation(); closeDownloadPreview(); });
  const download = makeElement('button', 'button primary small', translate('downloadsDownload'), 'downloads-preview-download');
  download.type = 'button';
  download.addEventListener('click', (event) => {
    event.stopPropagation();
    closeDownloadPreview();
    sendDownloads([item], DOWNLOAD_DEFAULTS, [item.name]);
  });
  foot.append(makeElement('span', 'downloads-selection', null, 'downloads-preview-spacer'), close, download);
  view.append(head, stage, foot);
  downloader.previewFrom = from;
  parts.listView.hidden = true;
  parts.popover.append(view);
  parts.popover.setAttribute('aria-labelledby', 'downloads-preview-heading');
  parts.previewView = view;
  (tag === 'img' ? close : media).focus({ preventScroll: true });
}
// The preview's players stopped and emptied (a detached player would go on playing).
function stopPreview() {
  const view = downloader.parts && downloader.parts.previewView;
  if (!view) return;
  for (const media of view.querySelectorAll('video, audio')) {
    media.pause();
    media.removeAttribute('src');
    media.load();
  }
}
function closeDownloadPreview(refocus = true) {
  const parts = downloader.parts;
  if (!parts || !parts.previewView) return;
  stopPreview();
  parts.previewView.remove();
  parts.previewView = null;
  parts.listView.hidden = false;
  parts.popover.setAttribute('aria-labelledby', 'downloads-heading');
  if (!refocus) return;
  const back = downloader.previewFrom;
  (back && back.isConnected && !back.disabled ? back : parts.search).focus({ preventScroll: true });
}

// Deep search: the page reloads with a hook in it (utils/media-scan.js) that finds what players hide; 'record' also records
// what they play. Reloading the page closes Windowful tabs over it: the media is there when it is opened again.
function deepSearchMenu(anchor) {
  const search = (downloader.answer && downloader.answer.search) || {};
  menu(anchor, [
    { prompt: translate('downloadsDeepPrompt'), note: translate('downloadsDeepNote') },
    { label: translate('downloadsDeepRun'), icon: 'radar', checked: !!search.deep && !search.record, run: () => deepSearch('deep') },
    { label: translate('downloadsRecordRun'), icon: 'record', checked: !!search.record, run: () => deepSearch('record') },
    ...(search.deep ? [null, { label: translate('downloadsDeepOff'), icon: 'close', run: () => deepSearch('stop') }] : []),
  ], { keepPops: true });
}
async function deepSearch(mode) {
  const answer = await mediaFiles({ action: 'search', mode }).catch(() => null);
  if (!answer || !answer.ok) return toast(translate('downloadsDeepFailed'));
  if (mode !== 'stop') return finish('switch');
  if (downloader.answer) downloader.answer.search = { deep: false, record: false };
  renderDownloads();
}
async function recorder(mode) {
  const answer = await mediaFiles({ action: 'recorder', mode }).catch(() => null);
  if (!answer || !answer.ok) return toast(translate('actionFailed'));
  const saved = mode === 'save';
  toast(translate(saved ? 'downloadsRecordingSaved' : 'downloadsRecordingDiscarded'));
  if (downloader.answer) downloader.answer = { ...downloader.answer, recording: null, search: { ...downloader.answer.search, record: false } };
  if (downloadsOpen()) renderDownloads();
}

// The files to the background: straight to the browser's downloads, or to the download page (several connections, a speed
// limit, a stream, a conversion…). `names`: each one's file name, without its extension; `quality`: Options' ('best', 'audio',
// 'smallest' or a height). A video's subtitles in Options' language go with it, named after it ("Film.en.vtt": players find them).
async function sendDownloads(items, options, names, quality = 'best') {
  const files = [];
  items.forEach((item, index) => {
    const file = chosenFile(item);
    const entry = {
      key: item.key, url: file.url, name: names[index], extension: extensionFor(file), format: file.format, kind: item.kind, size: shownSize(item), variant: variantFor(item, quality),
      convert: options.convert && canConvert(file.format, options.convert, item.kind) ? options.convert : '',
    };
    for (const field of ['audio', 'headers', 'tags', 'match', 'resolve']) if (file[field]) entry[field] = file[field];
    files.push(entry);
    for (const subtitle of subtitlesFor(item, options.subtitles)) {
      files.push({ key: subtitle.key, url: subtitle.url, name: `${names[index]}.${subtitle.quality}`, extension: 'vtt', format: 'vtt', kind: 'subtitle', convert: '', ...(subtitle.headers ? { headers: subtitle.headers } : {}) });
    }
  });
  const { pattern, subtitles, ...sent } = options;
  const answer = await mediaFiles({ action: 'download', items: files, options: { ...sent, quality: String(quality) } }).catch(() => null);
  if (!answer || !(answer.direct + answer.managed)) return toast(translate('downloadsFailed'));
  const count = answer.direct + answer.managed;
  toast(answer.failed ? translate('downloadsSomeFailed', { count: answer.failed }) : translate(answer.managed ? 'downloadsManaged' : 'downloadsStarted', { count }));
  for (const item of items) item.downloaded = true;
  renderDownloads();
}
// The quality asked for a stream: the one picked in its ⋯ menu, else Options' ('best', 'smallest' or a height), else the best.
function variantFor(item, quality) {
  if (!isStream(item.format)) return null;
  const variant = shownVariant(item);
  if (variant && !variant.url) return { height: variant.height || 0, bandwidth: variant.bandwidth || 0 };
  if (quality === 'smallest') return { height: 1, bandwidth: 1 };
  if (Number(quality) > 0) return { height: Number(quality), bandwidth: 1e12 }; // (the nearest height, the best of its kind)
  return null;
}

// Keys in the list: ↑/↓, Home/End move between the rows (to the same button), Enter downloads the row, Ctrl+A ticks them all.
function downloadsListKey(event) {
  const rows = [...downloader.parts.list.children];
  const row = event.target instanceof Element ? event.target.closest('.downloads-row') : null;
  if (!row) return;
  const i = rows.indexOf(row), key = event.key;
  const move = key === 'ArrowDown' ? i + 1 : key === 'ArrowUp' ? i - 1 : key === 'Home' ? 0 : key === 'End' ? rows.length - 1 : null;
  if (move !== null && !event.altKey && !event.ctrlKey && !event.metaKey) {
    event.preventDefault();
    const target = rows[Math.max(0, Math.min(rows.length - 1, move))];
    const control = target.querySelector(`[data-testid="${event.target.dataset.testid}"]:not(:disabled)`) || target.querySelector('button');
    control.focus();
    control.scrollIntoView({ block: 'nearest' });
  } else if (key === 'Enter' && !event.ctrlKey && !event.metaKey && !event.altKey && event.target.matches('input')) {
    event.preventDefault();
    const item = downloader.items.find((entry) => entry.key === row.dataset.key);
    if (item) row.querySelector('[data-testid="downloads-row-download"]').click();
  } else if (key.toLowerCase() === 'a' && (event.ctrlKey || event.metaKey) && !event.altKey) {
    event.preventDefault();
    downloader.parts.all.checked = true;
    downloader.parts.all.dispatchEvent(new Event('change'));
  } else if (key === 'Delete' && !event.ctrlKey && !event.metaKey && !event.altKey) {
    event.preventDefault();
    const item = downloader.items.find((entry) => entry.key === row.dataset.key);
    if (item) hideDownloads([item]);
  } else if (key === 'ContextMenu' || (key === 'F10' && event.shiftKey)) {
    event.preventDefault();
    menuKeyAt = performance.now(); // (the browser's contextmenu that follows the key: not again)
    row.querySelector('[data-testid="downloads-row-more"]').click();
  }
}
// The kinds: ←/→ (and Home/End) move between them.
function downloadsKindsKey(event) {
  const chips = [...downloader.parts.kinds.children], i = chips.indexOf(event.target), key = event.key;
  if (i < 0 || event.altKey || event.ctrlKey || event.metaKey) return;
  const step = key === 'ArrowRight' || key === 'ArrowLeft' ? ahead(key) : 0;
  const move = step ? (i + step + chips.length) % chips.length : key === 'Home' ? 0 : key === 'End' ? chips.length - 1 : -1;
  if (move < 0) return;
  event.preventDefault();
  chips[move].focus();
}
// Esc: the search emptied, else out of the preview or Options back to the list, else the card closes. In the list: Ctrl+Enter
// downloads the ticked rows, Ctrl+I turns the ticks round, Ctrl+F or / goes to the search.
function downloadsKey(event) {
  const parts = downloader.parts, search = parts.search, inList = !parts.previewView && !parts.optionsView;
  const control = event.ctrlKey || event.metaKey, typing = event.target instanceof Element && event.target.matches('input:not([type="checkbox"]), textarea, select');
  if (inList && control && !event.altKey && event.key === 'Enter') {
    event.preventDefault();
    if (!parts.download.disabled) parts.download.click();
    return;
  }
  if (inList && control && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'i' && !typing) {
    event.preventDefault();
    invertDownloads();
    return;
  }
  if (inList && ((control && !event.altKey && event.key.toLowerCase() === 'f') || (event.key === '/' && !control && !event.altKey && !typing))) {
    event.preventDefault();
    search.focus();
    search.select();
    return;
  }
  if (event.key !== 'Escape') return;
  event.preventDefault();
  event.stopPropagation();
  if (event.target === search && search.value) { search.value = downloader.query = ''; renderDownloads(); } // first the search
  else if (parts.previewView) closeDownloadPreview();
  else if (parts.optionsView) closeDownloadOptions(); else parts.popover.close();
}

// ---- Options: where and how the files are downloaded (one file: its name; several: a name pattern), remembered.
function openDownloadOptions(items, from = document.activeElement) {
  if (!items.length || !downloadsOpen()) return;
  const parts = downloader.parts, settings = downloader.settings, answer = downloader.answer || {};
  const single = items.length === 1 ? items[0] : null;
  const view = makeElement('form', 'downloads-view downloads-options-view', null, 'downloads-options-view');
  view.noValidate = true;
  const head = makeElement('div', 'downloads-head', null, 'downloads-options-head');
  const back = downloadsIconButton('back', translate('back'), 'downloads-options-back');
  back.addEventListener('click', (event) => { event.stopPropagation(); closeDownloadOptions(); });
  const titles = makeElement('div', 'downloads-titles', null, 'downloads-options-titles');
  const heading = makeElement('h4', '', translate('downloadsOptionsHeading'), 'downloads-options-heading');
  heading.id = 'downloads-options-heading';
  titles.append(heading, makeElement('span', 'downloads-status', single ? single.name + '.' + extensionFor(single) : translate('downloadsFiles', { count: items.length }), 'downloads-options-subject'));
  head.append(back, titles);
  const body = makeElement('div', 'downloads-options-body', null, 'downloads-options-body');
  const input = (label, testid, value, placeholder = '') => {
    const field = makeElement('label', 'downloads-field wide', null, testid + '-field');
    const box = makeElement('input', '', null, testid);
    box.type = 'text';
    box.value = value;
    box.spellcheck = false;
    box.autocomplete = 'off';
    if (placeholder) box.placeholder = placeholder;
    field.append(makeElement('span', 'downloads-label', label, testid + '-label'), box);
    return { field, box };
  };
  const checkbox = (label, testid, checked) => {
    const field = makeElement('label', 'check downloads-toggle', null, testid + '-field');
    const box = makeElement('input', '', null, testid);
    box.type = 'checkbox';
    box.checked = checked;
    field.append(box, makeElement('span', '', label, testid + '-label'));
    return { field, box };
  };
  const section = (legend, testid, children) => {
    const set = makeElement('fieldset', 'downloads-section', null, testid);
    set.append(makeElement('legend', 'downloads-legend', legend, testid + '-legend'), ...children.filter(Boolean));
    return set;
  };
  const grid = (testid, entries) => {
    const shown = entries.filter(Boolean);
    if (!shown.length) return null;
    const box = makeElement('div', 'downloads-grid', null, testid);
    box.append(...shown.map((entry) => entry.field));
    return box;
  };
  const toggleRow = (testid, entries) => {
    const shown = entries.filter(Boolean);
    if (!shown.length) return null;
    const box = makeElement('div', 'downloads-toggles', null, testid);
    box.append(...shown.map((entry) => entry.field));
    return box;
  };
  // Saving: a folder inside Downloads (the browser saves nowhere else unless it asks), the name (one file's own, or a
  // pattern for several, its tokens a press away), a name taken, and where it goes.
  const folder = input(translate('downloadsFolder'), 'downloads-option-folder', settings.folder, translate('downloadsFolderPlaceholder'));
  const name = single
    ? input(translate('downloadsName'), 'downloads-option-name', single.name)
    : input(translate('downloadsPattern'), 'downloads-option-pattern', settings.pattern || '{name}');
  const suffix = single ? makeElement('span', 'downloads-suffix', '', 'downloads-option-extension') : null;
  if (suffix) name.field.append(suffix);
  const tokens = makeElement('div', 'downloads-tokens', null, 'downloads-option-tokens');
  if (!single) {
    tokens.setAttribute('role', 'group');
    tokens.setAttribute('aria-label', translate('downloadsTokens'));
    for (const token of NAME_TOKENS) {
      const button = makeElement('button', 'chip downloads-token', `{${token}}`, 'downloads-option-token');
      button.type = 'button';
      button.addEventListener('click', (event) => {
        event.stopPropagation();
        const box = name.box, start = box.selectionStart ?? box.value.length, end = box.selectionEnd ?? box.value.length;
        box.value = box.value.slice(0, start) + `{${token}}` + box.value.slice(end);
        box.focus();
        box.setSelectionRange(start + token.length + 2, start + token.length + 2);
        paintPath();
      });
      tokens.append(button);
    }
  }
  const path = makeElement('p', 'popover-fine-print downloads-path', null, 'downloads-option-path');
  path.setAttribute('aria-live', 'polite');
  const conflict = downloadsSelect(translate('downloadsConflict'), 'downloads-option-conflict', [['uniquify', translate('downloadsConflictNumber')], ['overwrite', translate('downloadsConflictReplace')]], settings.conflict, () => {});
  const saveAs = checkbox(translate('downloadsSaveAs'), 'downloads-option-save-as', settings.saveAs);
  const show = checkbox(translate('downloadsShowWhenDone'), 'downloads-option-show', settings.showWhenDone);
  const zip = items.length > 1 ? checkbox(translate('downloadsZip'), 'downloads-option-zip', settings.zip) : null;

  // Format: the quality (a stream's heights; a video found only when downloaded, any height or its sound), a conversion,
  // the video's subtitles, a part of it only, its sound track, its tags.
  const streams = items.filter((item) => isStream(item.format));
  const resolvable = items.some((item) => item.resolve && item.kind === 'video');
  const heights = [...new Set([
    ...streams.flatMap((item) => (item.variants || []).map((variant) => variant.height)), ...(resolvable ? DOWNLOAD_HEIGHTS : []),
  ].filter((height) => height > 0))].sort((first, second) => second - first);
  const quality = streams.length || resolvable ? downloadsSelect(translate('downloadsQuality'), 'downloads-option-quality', [
    ['best', translate('downloadsQualityBest')], ...heights.map((height) => [height, `${height}p`]),
    ...(streams.length ? [['smallest', translate('downloadsQualitySmallest')]] : []), ...(resolvable ? [['audio', translate('downloadsQualityAudio')]] : []),
  ], 'best', () => paintPath()) : null;
  const hasVideo = items.some((item) => item.kind === 'video');
  const targets = [...CONVERT_FORMATS.video, ...CONVERT_FORMATS.audio].filter((to) => items.some((item) => canConvert(chosenFile(item).format, to, item.kind)));
  const convertLabel = (to) => (hasVideo && CONVERT_FORMATS.audio.includes(to) ? translate('downloadsConvertSound', { format: to.toUpperCase() }) : to.toUpperCase());
  const convert = targets.length ? downloadsSelect(translate('downloadsConvert'), 'downloads-option-convert', [
    ['', translate('downloadsConvertKeep')], ...targets.map((to) => [to, convertLabel(to)]),
  ], targets.includes(settings.convert) ? settings.convert : '', () => paintPath()) : null;
  const languages = [...new Map(items.flatMap((item) => {
    if (item.kind !== 'video' || !item.provider) return [];
    const prefix = `${String(item.key).split(':').slice(0, 2).join(':')}:subtitle:`;
    return downloader.items.filter((row) => row.kind === 'subtitle' && String(row.key).startsWith(prefix)).map((row) => [subtitleValue(row), row]);
  })).values()];
  const languageName = (code) => { try { return new Intl.DisplayNames([uiLang()], { type: 'language' }).of(code) || code; } catch { return code; } };
  const subtitleLabel = (row) => (row.automatic ? translate('downloadsSubtitleAutomatic', { language: languageName(row.quality) }) : languageName(row.quality));
  const subtitles = languages.length ? downloadsSelect(translate('downloadsSubtitles'), 'downloads-option-subtitles', [
    ['', translate('downloadsSubtitlesNone')], ...languages.map((row) => [subtitleValue(row), subtitleLabel(row)]).sort((first, second) => first[1].localeCompare(second[1], uiLang())),
  ], languages.some((row) => subtitleValue(row) === settings.subtitles) ? settings.subtitles : '', () => {}) : null;
  const trimmable = single && (single.kind === 'video' || single.kind === 'audio') && !single.live && !isPlayerStream(single);
  const trimFrom = trimmable ? input(translate('downloadsTrimFrom'), 'downloads-option-trim-from', '', '0:00') : null;
  const trimTo = trimmable ? input(translate('downloadsTrimTo'), 'downloads-option-trim-to', '', single.duration ? formatDuration(single.duration) : '') : null;
  const trimError = makeElement('p', 'downloads-option-error', null, 'downloads-option-trim-error');
  trimError.id = 'downloads-option-trim-error';
  trimError.setAttribute('role', 'alert');
  trimError.hidden = true;
  const trimRow = trimmable ? makeElement('div', 'downloads-trim', null, 'downloads-option-trim') : null;
  if (trimRow) {
    for (const entry of [trimFrom, trimTo]) {
      entry.field.classList.remove('wide');
      entry.box.inputMode = 'decimal';
      entry.box.addEventListener('input', () => { entry.box.removeAttribute('aria-invalid'); entry.box.removeAttribute('aria-describedby'); trimError.hidden = true; });
    }
    trimRow.append(trimFrom.field, trimTo.field);
  }
  const audio = streams.length ? checkbox(translate('downloadsAudioTrack'), 'downloads-option-audio', settings.audio) : null;
  const tags = items.some((item) => item.tags) ? checkbox(translate('downloadsTags'), 'downloads-option-tags', settings.tags) : null;

  // Connection: how many at once to the server, a speed limit, tries again, the page it is fetched for.
  const connections = downloadsSelect(translate('downloadsConnections'), 'downloads-option-connections', DOWNLOAD_CONNECTIONS.map((count) => [count, String(count)]), settings.connections, () => {});
  const speed = downloadsSelect(translate('downloadsSpeed'), 'downloads-option-speed', DOWNLOAD_SPEEDS.map((value) => [value, value ? formatBytes(value, uiLang(), true) : translate('downloadNoLimit')]), settings.speedLimit, () => {});
  const retries = downloadsSelect(translate('downloadsRetries'), 'downloads-option-retries', DOWNLOAD_RETRIES.map((count) => [count, String(count)]), settings.retries, () => {});
  const referer = input(translate('downloadsReferer'), 'downloads-option-referer', answer.url || '', 'https://');

  // The name a file is saved as: its own extension, or the one it is converted to.
  const extensionOfItem = (item) => {
    const to = convert ? convert.select.value : '';
    if (to && canConvert(chosenFile(item).format, to, item.kind)) return to;
    return quality && quality.select.value === 'audio' && item.resolve ? 'm4a' : extensionFor(chosenFile(item));
  };
  const namesFor = () => {
    if (single) return [safeFileName(name.box.value) || single.name];
    const date = new Date().toISOString().slice(0, 10), width = String(items.length).length;
    return items.map((item, index) => fillPattern(name.box.value, {
      name: item.name, title: answer.title || '', site: hostOf(answer.url || ''), quality: item.quality || '', index: String(index + 1).padStart(width, '0'), date, kind: item.kind,
    }));
  };
  const paintPath = () => {
    const where = ['Downloads', safeFolder(folder.box.value)].filter(Boolean).join('/');
    if (suffix) suffix.textContent = '.' + extensionOfItem(single);
    path.textContent = zip && zip.box.checked
      ? translate('downloadsWhere', { path: `${where}/${safeFileName(answer.title || hostOf(answer.url || '') || 'media')}.zip` })
      : translate('downloadsWhere', { path: `${where}/${namesFor()[0]}.${extensionOfItem(items[0])}` });
  };
  folder.box.addEventListener('input', paintPath);
  name.box.addEventListener('input', paintPath);
  if (zip) zip.box.addEventListener('change', paintPath);

  body.append(
    section(translate('downloadsSectionSave'), 'downloads-section-save', [
      folder.field, name.field, single ? null : tokens, path, grid('downloads-option-save-grid', [conflict]), toggleRow('downloads-option-save-toggles', [saveAs, show, zip]),
    ]),
    section(translate('downloadsSectionFormat'), 'downloads-section-format', [
      grid('downloads-option-format-grid', [quality, convert, subtitles]), trimRow, trimRow ? trimError : null, toggleRow('downloads-option-format-toggles', [audio, tags]),
    ]),
    section(translate('downloadsSectionTransfer'), 'downloads-section-transfer', [
      grid('downloads-option-grid', [connections, speed, retries]), referer.field,
    ]),
    makeElement('p', 'popover-fine-print', translate('downloadsOptionsNote'), 'downloads-options-note'),
  );
  const selects = [quality, convert, subtitles, conflict, connections, speed, retries].filter(Boolean);
  const foot = makeElement('div', 'downloads-foot', null, 'downloads-options-foot');
  const reset = makeElement('button', 'button quiet small', translate('downloadsReset'), 'downloads-option-reset');
  reset.type = 'button';
  reset.addEventListener('click', (event) => {
    event.stopPropagation();
    folder.box.value = DOWNLOAD_DEFAULTS.folder;
    if (!single) name.box.value = DOWNLOAD_DEFAULTS.pattern;
    const values = [
      [quality, 'best'], [convert, DOWNLOAD_DEFAULTS.convert], [subtitles, DOWNLOAD_DEFAULTS.subtitles], [conflict, DOWNLOAD_DEFAULTS.conflict],
      [connections, DOWNLOAD_DEFAULTS.connections], [speed, DOWNLOAD_DEFAULTS.speedLimit], [retries, DOWNLOAD_DEFAULTS.retries],
    ];
    for (const [entry, value] of values) {
      if (!entry) continue;
      entry.select.value = String(value);
      entry.select._fancy.sync();
    }
    for (const [entry, value] of [[saveAs, 'saveAs'], [show, 'showWhenDone'], [audio, 'audio'], [tags, 'tags'], [zip, 'zip']]) if (entry) entry.box.checked = DOWNLOAD_DEFAULTS[value];
    for (const entry of [trimFrom, trimTo]) if (entry) { entry.box.value = ''; entry.box.removeAttribute('aria-invalid'); entry.box.removeAttribute('aria-describedby'); }
    trimError.hidden = true;
    referer.box.value = answer.url || '';
    paintPath();
  });
  const cancel = makeElement('button', 'button small', translate('cancel'), 'downloads-option-cancel');
  cancel.type = 'button';
  cancel.addEventListener('click', (event) => { event.stopPropagation(); closeDownloadOptions(); });
  const start = makeElement('button', 'button primary small', translate('downloadsDownloadCount', { count: items.length }), 'downloads-option-download');
  start.type = 'submit';
  foot.append(reset, makeElement('span', 'downloads-selection', null, 'downloads-options-spacer'), cancel, start);
  view.append(head, body, foot);
  // A part only: from and to as seconds, m:ss or h:mm:ss; a wrong one is said and focused.
  const readTrim = () => {
    if (!trimmable) return { trim: null };
    const from = trimFrom.box.value.trim() ? parseTime(trimFrom.box.value) : 0;
    const to = trimTo.box.value.trim() ? parseTime(trimTo.box.value) : 0;
    const longest = single.duration || Infinity;
    const wrong = !Number.isFinite(from) || from >= longest ? trimFrom : !Number.isFinite(to) || (to && (to <= from || to > longest + 1)) ? trimTo : null;
    if (wrong) return { wrong };
    return { trim: from > 0 || to > 0 ? { start: from, end: to } : null };
  };
  view.addEventListener('submit', (event) => {
    event.preventDefault();
    const { trim, wrong } = readTrim();
    if (wrong) {
      trimError.textContent = translate('downloadsTrimInvalid');
      trimError.hidden = false;
      wrong.box.setAttribute('aria-invalid', 'true');
      wrong.box.setAttribute('aria-describedby', trimError.id);
      wrong.box.focus();
      return;
    }
    const chosen = {
      folder: safeFolder(folder.box.value), ...(single ? {} : { pattern: name.box.value.trim() || DOWNLOAD_DEFAULTS.pattern }), conflict: conflict.select.value,
      saveAs: saveAs.box.checked, connections: Number(connections.select.value), speedLimit: Number(speed.select.value), retries: Number(retries.select.value),
      showWhenDone: show.box.checked, audio: audio ? audio.box.checked : settings.audio, convert: convert ? convert.select.value : settings.convert,
      subtitles: subtitles ? subtitles.select.value : settings.subtitles, tags: tags ? tags.box.checked : settings.tags, zip: zip ? zip.box.checked : settings.zip,
    };
    saveDownloadSettings(chosen);
    const sent = { ...chosen, convert: convert ? chosen.convert : '', subtitles: subtitles ? chosen.subtitles : '', zip: zip ? chosen.zip : false };
    sendDownloads(items, { ...sent, referer: referer.box.value.trim(), ...(trim ? { trim } : {}) }, namesFor(), quality ? quality.select.value : 'best');
    downloader.selected.clear();
    closeDownloadOptions();
  });
  parts.listView.hidden = true;
  parts.popover.append(view);
  parts.popover.setAttribute('aria-labelledby', 'downloads-options-heading');
  parts.optionsView = view;
  downloader.optionsFrom = from;
  for (const entry of selects) fancySelect(entry.select, { inPop: true });
  paintPath();
  name.box.focus({ preventScroll: true });
  if (single) name.box.select();
}
function closeDownloadOptions() {
  const parts = downloader.parts;
  if (!parts || !parts.optionsView) return;
  document.querySelectorAll('.menu').forEach((x) => x.close());
  parts.optionsView.remove();
  parts.optionsView = null;
  parts.listView.hidden = false;
  parts.popover.setAttribute('aria-labelledby', 'downloads-heading');
  renderDownloads();
  const back = downloader.optionsFrom;
  (back && back.isConnected && !back.disabled ? back : parts.search).focus({ preventScroll: true });
}

// ---- the archive: tabs moved into the "Tabs Archive" bookmarks folder (in "Other bookmarks", utils/archive.js).
// Archiving bookmarks a tab there and closes it; opening it from the archive (its overlay, or the search's
// "Archived" section) takes it out of the folder and opens it in a new tab.
async function loadArchived() {
  state.archived = await getArchived().catch(() => []);
  state.archivePreviews = await readPreviews(state.archived.map((x) => x.url)).catch(() => ({}));
}
async function archiveTabs(tabs) {
  const reopenableTabs = tabs.filter((x) => isWorthReopening(urlOf(x)));
  if (!reopenableTabs.length) return toast(translate('archiveCant'));
  if (!chrome.bookmarks) return toast(translate('dropdownNoMarks'));
  const undo = undoRecord(reopenableTabs);
  const added = await addArchived(reopenableTabs.map((x) => ({ url: urlOf(x), title: x.title || '' })));
  await loadArchived(); // before the tabs close, so "Recently closed" leaves them out
  const tabIds = reopenableTabs.map((x) => x.id);
  const includesOwnTab = CONTEXT.mode === 'overlay' && tabIds.includes(CONTEXT.sourceTab); // closing the tab we sit on closes us: do it last
  await chrome.tabs.remove(tabIds.filter((id) => !includesOwnTab || id !== CONTEXT.sourceTab)).catch(() => {});
  if (includesOwnTab) return chrome.tabs.remove(CONTEXT.sourceTab);
  const closedAt = Date.now();
  forgetTabs(tabIds); // (their ticks go with them; the other cards keep theirs)
  toast(translate('archivedCount', { count: added.length }), null, { label: translate('undo'), run: () => unarchive(added, undo, closedAt) });
}
// Undo an archive: out of the folder, and the tabs back where they were (with their history, as a closing's Undo).
async function unarchive(added, group, closedAt) {
  await removeArchived(added.map((x) => x.id));
  await reopenAt(group, closedAt);
  toast(translate('reopenedCount', { count: group.length }));
  await reload();
}
// Open an archived page: out of the archive, into a new tab in the window Windowful tabs was opened from.
async function openArchived(item) {
  if (state.done) return;
  try {
    await removeArchived([item.id]);
    if (CONTEXT.mode === 'window') await chrome.windows.update(CONTEXT.sourceWindow, { focused: true }).catch(() => {});
    await chrome.tabs.create({ url: item.url, windowId: CONTEXT.sourceWindow, active: true });
    finish('switch');
  } catch (error) {
    console.warn('[Windowful tabs] could not open an archived tab:', error && error.message);
    finish('cancel');
  }
}

// The archive overlay (the Archive button, top right): every archived tab, over the switcher. The red ×
// or Esc closes it; clicking a card opens that tab, its × (or Del) takes it out of the archive without
// opening it. Arrows move, Enter opens. `sel` is the card to select (redrawn after a removal).
const ARCHIVE_SELECTOR = '.archive-dialog.archive-view'; // the archive dialog (the history's and the bookmarks' share its look, .archive-dialog)
const archiveOpen = () => !!document.querySelector(ARCHIVE_SELECTOR);
async function openArchive(selectedIndex = 0) {
  closeDrawer(false);
  closePops();
  closeBig();
  hideTip();
  state.dropdown.hidden = true;
  renderDropdown();
  await loadArchived();
  if (state.done) return;
  let back = document.querySelector(ARCHIVE_SELECTOR);
  if (!back) {
    back = viewDialog('archive-view', 'archive-overlay', 'archive-heading', closeArchive).back;
    elements.app.append(back);
  }
  const panel = back.firstChild;
  const head = makeElement('div', 'archive-head', null, 'archive-header');
  const title = makeElement('h2', 'archive-title', translate('archiveTitle'), 'archive-title');
  title.id = 'archive-heading';
  title.append(makeElement('span', 'count-badge', String(state.archived.length), 'archive-count'));
  const x = makeElement('button', 'archive-close', null, 'archive-close');
  x.type = 'button';
  x.append(svgOf(ICON.close));
  x.title = translate('archiveClose') + ' (Esc)';
  x.setAttribute('aria-label', translate('archiveClose'));
  x.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) closeArchive(); });
  head.append(title, dialogSubtitle(translate('archiveWhere'), 'archive-location'), x);
  const body = makeElement('div', 'archive-body', null, 'archive-body');
  if (!chrome.bookmarks) body.append(makeElement('p', 'empty', translate('dropdownNoMarks'), 'archive-no-bookmarks'));
  else if (!state.archived.length) body.append(makeElement('p', 'empty', translate('archiveEmpty'), 'archive-empty'));
  else {
    const grid = makeElement('div', 'history-list', null, 'archive-grid');
    grid.setAttribute('role', 'listbox');
    grid.setAttribute('aria-labelledby', 'archive-heading');
    grid.tabIndex = 0; // the focus: the keys move its selection, Enter opens it (Tab reaches the ×, where Enter closes)
    grid.append(...state.archived.map((item, i) => archiveCard(item, i)));
    body.append(grid);
  }
  panel.replaceChildren(head, body);
  updateInert();
  archiveSelect(selectedIndex);
  (panel.querySelector('[data-testid="archive-grid"]') || x).focus({ preventScroll: true });
}
// An archived page as a row: its preview (or its icon), its title, its site and when it was archived, and its button
// that takes it out of the archive. A click (Enter) opens it, and takes it out; a middle-click (Ctrl+Enter) the same,
// behind Windowful tabs, which stays.
function archiveCard(item, i) {
  const entry = { kind: 'archived', item, url: item.url, preview: state.archivePreviews[normalizeUrl(item.url)] || null };
  const title = item.title || hostOf(item.url) || translate('untitled');
  const row = makeElement('div', 'bookmarks-view-row mark', null, 'card-archived');
  row.id = 'archive-' + item.id;
  row.setAttribute('role', 'option');
  row.title = translate('archiveOpenTip', { title }) + '\n' + item.url;
  const picture = makeElement('div', 'bookmarks-view-picture' + (entry.preview ? '' : ' bare'), null, entry.preview ? 'card-thumb' : 'card-no-preview');
  const image = makeElement('img', entry.preview ? 'shot' : 'favicon', null, entry.preview ? 'card-preview' : 'card-tile-favicon');
  image.src = entry.preview ? entry.preview.img : favicon(item.url);
  image.alt = '';
  picture.append(image);
  const text = makeElement('div', 'bookmarks-view-text', null, 'card-text');
  const subtitle = makeElement('span', 'bookmarks-view-subtitle', siteOf(item.url) || item.url, 'card-archived-site');
  const ago = timeAgo(item.t / 1000);
  if (ago) subtitle.append(' · ', makeElement('span', '', ago, 'card-archived-ago'));
  text.append(makeElement('span', 'bookmarks-view-title', customTitle(item.url) || title, 'card-title'), subtitle);
  const actions = makeElement('div', 'bookmarks-view-actions', null, 'card-quick-actions');
  const x = deleteButton(translate('archiveRemove'), 'card-unarchive', () => dropArchived(item, i).catch((error) => toast(translate('errorUnarchive'), error)));
  x.classList.add('quick-button');
  actions.append(x);
  row.append(...(state.cardSize === 'list' ? [] : [picture]), text, actions); // (Settings -> Card size: List, no pictures)
  mouseOnly(row); // its button is Del
  row.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) openArchived(item); });
  onMiddleClick(row, () => archivedBehind(item, i).catch((error) => toast(translate('actionFailed'), error)));
  return row;
}
// Open an archived page in a new tab behind Windowful tabs, which stays (a middle-click, Ctrl+Enter): it leaves the archive,
// as when it is opened. Undo puts it back there and closes that tab.
async function archivedBehind(item, i) {
  const tab = await chrome.tabs.create({ url: item.url, windowId: CONTEXT.sourceWindow, active: false });
  await removeArchived([item.id]);
  if (archiveOpen()) await openArchive(i);
  toast(translate('openedCount', { count: 1 }), null, { label: translate('undo'), run: async () => {
    await addArchived([item]);
    await chrome.tabs.remove(tab.id).catch(() => {});
    if (archiveOpen()) await openArchive(i);
    await reload();
  } });
  await reload();
}
// Take a page out of the archive without opening it (the × on its card, or Del). Undo puts it back.
async function dropArchived(item, i) {
  await removeArchived([item.id]);
  await openArchive(i);
  toast(translate('archiveRemoved'), null, { label: translate('undo'), run: async () => { await addArchived([item]); if (archiveOpen()) await openArchive(i); } });
}
function archiveSelect(i, scroll = true) {
  const cards = [...document.querySelectorAll(ARCHIVE_SELECTOR + ' [role=option]')];
  if (!cards.length) return;
  state.archiveSelected = Math.max(0, Math.min(cards.length - 1, i));
  cards.forEach((card, index) => card.setAttribute('aria-selected', String(index === state.archiveSelected)));
  cards[state.archiveSelected].closest('[role=listbox]').setAttribute('aria-activedescendant', cards[state.archiveSelected].id);
  if (scroll) cards[state.archiveSelected].scrollIntoView({ block: 'nearest' });
}
function closeArchive() {
  document.querySelectorAll(ARCHIVE_SELECTOR).forEach((node) => node.remove());
  updateInert();
  viewBack(elements.archiveButton).focus({ preventScroll: true }); // back to what opened it
}
// While the archive is open it has the keyboard.
// A dialog's subtitle, beside its title: cut short where there is no room, so the whole of it is its tooltip.
function dialogSubtitle(text, testid) {
  const element = makeElement('span', 'archive-subtitle', text, testid);
  element.title = text;
  return element;
}
function archiveKey(event) {
  const key = event.key;
  if (MODIFIERS.has(key)) return;
  if ((key === 'Enter' || key === ' ') && event.target instanceof Element && event.target.closest('button')) return; // a focused button (its ×) does what it says
  event.preventDefault();
  event.stopPropagation();
  if (key === 'Escape') return closeArchive();
  // Ctrl+Z (⌘Z): the Undo of the note at the bottom ("Removed from the archive · Undo").
  if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.code === 'KeyZ') { if (!event.repeat) toastUndo(); return; }
  const cards = [...document.querySelectorAll(ARCHIVE_SELECTOR + ' [role=option]')];
  if (!cards.length) return;
  if (key === 'Delete' || (IS_MAC && event.metaKey && key === 'Backspace')) {
    if (event.repeat) return;
    if (!keysAllowed()) return finish('cancel');
    return dropArchived(state.archived[state.archiveSelected], state.archiveSelected).catch((error) => toast(translate('errorUnarchive'), error));
  }
  if (key === 'Enter') {
    if (!keysAllowed()) return finish('cancel');
    if (event.ctrlKey || event.metaKey) { if (!event.repeat) archivedBehind(state.archived[state.archiveSelected], state.archiveSelected).catch((error) => toast(translate('actionFailed'), error)); return; } // behind, Windowful tabs stays
    return openArchived(state.archived[state.archiveSelected]);
  }
  if (['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].includes(key)) return archiveSelect(state.archiveSelected + (key === 'ArrowDown' ? 1 : key === 'ArrowUp' ? -1 : ahead(key))); // a list: one row at a time
  if (key === 'Home' || key === 'End') return archiveSelect(key === 'Home' ? 0 : cards.length - 1);
}

// ---- the menu (☰, top left): a drawer from the left, over the dimmed switcher, with History, Bookmarks, Archive and
// Settings. A press on one closes it and opens that dialog; Esc, × or a press beside it close it (back to ☰). ↑ ↓ move
// between its buttons. A dialog opened from it gives the focus back to ☰ when it closes.
const drawerOpen = () => !elements.drawerBack.hidden;
function openDrawer() {
  if (drawerOpen()) return closeDrawer();
  closePops();
  hideTip();
  state.dropdown.hidden = true;
  renderDropdown();
  elements.drawerBack.hidden = false;
  elements.menuButton.setAttribute('aria-expanded', 'true');
  updateInert();
  byId('history-button').focus({ preventScroll: true });
}
function closeDrawer(refocus = true) {
  if (!drawerOpen()) return;
  elements.drawerBack.hidden = true;
  elements.menuButton.setAttribute('aria-expanded', 'false');
  updateInert();
  if (refocus) elements.menuButton.focus({ preventScroll: true });
}
// Where the focus goes back to when a dialog closes: the button that opened it while it can have the focus (shown),
// else ☰ (the button was in the menu, closed since).
const viewBack = (button) => (button && button.isConnected && button.getClientRects().length && !button.closest('[hidden]') ? button : elements.menuButton);
function drawerKey(event) {
  const key = event.key;
  if (MODIFIERS.has(key)) return;
  const items = [...elements.drawerBack.querySelectorAll('button.drawer-item')];
  const i = items.indexOf(document.activeElement);
  if (key === 'Escape') { event.preventDefault(); event.stopPropagation(); return closeDrawer(); }
  if (key === 'ArrowDown' || key === 'ArrowUp') { event.preventDefault(); return items[(i + (key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus(); }
  if (key === 'Home' || key === 'End') { event.preventDefault(); return items[key === 'Home' ? 0 : items.length - 1].focus(); }
  if (key === 'Enter' || key === ' ' || key === 'Tab') return; // its buttons' own
  event.preventDefault(); // (nothing else reaches the switcher behind it)
}
// The History, Bookmarks and Archive dialogs, as Settings: a dimmed backdrop (a press on it closes the dialog) and a
// panel with a title bar. Returns { back, panel }.
function viewDialog(className, testid, labelledby, close) {
  const back = makeElement('div', 'archive-dialog ' + className, null, testid);
  back.addEventListener('click', (event) => { event.stopPropagation(); if (event.target === back && pointerAllowed()) close(); }); // (never closes the switcher)
  const panel = makeElement('div', 'archive-panel', null, testid.replace('-overlay', '-panel'));
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-labelledby', labelledby);
  back.append(panel);
  return { back, panel };
}

// ---- Highlights (the menu, after Bookmarks; the palette; the mark on a tab's card): the text highlighted on pages
// (highlighter.js, kept by utils/highlights.js), grouped by page: its icon, title, site, how many, and the page's note (the
// one its cards show). The box finds highlights by their text or note, or by their page's title, address or note; the
// colour chips show only those colours; Recent or By page orders them. A click (Enter) opens the page scrolled to the
// highlight (the background's openHighlight); its bin (Del) deletes it, with Undo (Ctrl+Z); Ctrl+C copies it with a link
// to it. A page's buttons: its note, its highlights as Markdown copied or saved as a .md file; the bar's do the same
// for every page shown. Typing anywhere goes to the box; Esc empties it, then closes.
const highlightsOpen = () => !!document.querySelector('.highlights-view');
async function openHighlights({ page = '' } = {}) {
  closeDrawer(false);
  if (settingsOpen()) closeSettings();
  if (backupOpen()) closeBackup();
  closePops();
  closeBig();
  hideTip();
  state.dropdown.hidden = true;
  renderDropdown();
  if (archiveOpen()) closeArchive();
  if (historyOpen()) closeHistory();
  if (bookmarksOpen()) closeBookmarks();
  const [pages, notes] = await Promise.all([getHighlights(), getNotes().catch(() => state.notes)]);
  if (state.done) return;
  state.notes = notes;
  state.highlightCounts = highlightCounts(pages);
  document.querySelectorAll('.highlights-view').forEach((element) => element.remove());
  const { back, panel } = viewDialog('highlights-view', 'highlights-overlay', 'highlights-heading', closeHighlights);
  const head = makeElement('div', 'archive-head', null, 'highlights-header');
  const title = makeElement('h2', 'archive-title', translate('highlightsTitle'), 'highlights-title');
  title.id = 'highlights-heading';
  const count = makeElement('span', 'count-badge', '', 'highlights-count');
  title.append(count);
  const x = makeElement('button', 'archive-close', null, 'highlights-close');
  x.type = 'button';
  x.append(svgOf(ICON.close));
  x.title = translate('highlightsClose') + ' (Esc)';
  x.setAttribute('aria-label', translate('highlightsClose'));
  x.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) closeHighlights(); });
  head.append(title, dialogSubtitle(translate('highlightsSubtitle'), 'highlights-subtitle'), x);
  // the bar: the search box, a chip per colour, the order, and copy / save all that is shown as Markdown
  const tools = makeElement('div', 'bookmarks-view-tools', null, 'highlights-tools');
  const find = searchField('highlights-search', translate('highlightsSearch'), translate('highlightsSearchAria'));
  find.input.setAttribute('aria-controls', 'highlights-list');
  let findTimer = null;
  const runFind = () => { clearTimeout(findTimer); findTimer = null; const view = state.highlightsView; if (view && view.query !== find.input.value.trim()) { view.query = find.input.value.trim(); drawHighlights({ select: 0 }); } };
  find.input.addEventListener('input', () => { clearTimeout(findTimer); findTimer = setTimeout(runFind, 120); });
  const colors = makeElement('div', 'highlights-colors', null, 'highlights-colors');
  colors.setAttribute('role', 'group');
  colors.setAttribute('aria-label', translate('highlightsColors'));
  for (const color of HIGHLIGHT_COLORS) {
    const chip = makeElement('button', 'highlights-color', null, 'highlights-color');
    chip.type = 'button';
    chip.dataset.color = color;
    chip.setAttribute('aria-pressed', 'false');
    chip.title = translate('groupColorName', { color });
    chip.setAttribute('aria-label', chip.title);
    chip.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) highlightsColor(color); });
    colors.append(chip);
  }
  const sort = makeElement('select', '', null, 'highlights-sort');
  sort.setAttribute('aria-label', translate('highlightsSortAria'));
  for (const [value, label] of [['recent', translate('highlightsSortRecent')], ['page', translate('highlightsSortPage')]]) {
    const option = makeElement('option', '', label, 'highlights-sort-option');
    option.value = value;
    sort.append(option);
  }
  sort.addEventListener('change', () => { if (state.highlightsView) { state.highlightsView.sort = sort.value; drawHighlights({ select: 0 }); } });
  const tool = (testid, icon, label, action) => {
    const toolButton = makeElement('button', 'action', null, testid);
    toolButton.type = 'button';
    toolButton.append(svgOf(ICON[icon]), makeElement('span', '', label, testid + '-label'));
    toolButton.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) Promise.resolve(action()).catch((error) => toast(translate('actionFailed'), error)); });
    return toolButton;
  };
  const copyAll = tool('highlights-copy-all', 'markdown', translate('highlightsCopyAll'), () => highlightsCopy(state.highlightsView.groups));
  const saveAll = tool('highlights-save-all', 'download', translate('highlightsSaveAll'), () => highlightsSave(state.highlightsView.groups));
  tools.append(find.box, colors, sort, copyAll, saveAll);
  const body = makeElement('div', 'archive-body', null, 'highlights-body');
  const list = makeElement('div', 'highlights-list', null, 'highlights-list');
  list.id = 'highlights-list';
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-labelledby', 'highlights-heading');
  const empty = makeElement('p', 'empty highlights-empty', '', 'highlights-empty');
  body.append(empty, list);
  panel.append(head, tools, body);
  elements.app.append(back);
  state.highlightsView = { pages, query: '', colors: new Set(), sort: 'recent', groups: [], rows: [], selected: 0, back, body, list, empty, count, find: find.input, chips: colors, copyAll, saveAll, flushFind: runFind };
  fancySelect(sort);
  updateInert();
  drawHighlights({ page });
  find.input.focus({ preventScroll: true });
}
// The pages shown and their highlights shown, in their order: [{ key, page, items }].
function highlightGroups() {
  const view = state.highlightsView;
  const words = fold(view.query).split(/\s+/).filter(Boolean);
  const recent = view.sort !== 'page';
  const groups = [];
  for (const [key, page] of Object.entries(view.pages)) {
    const pageText = [customTitle(page.url), page.title, page.url, noteAt(key)].join('\n');
    let items = page.items.filter((item) => (!view.colors.size || view.colors.has(item.color))
      && (!words.length || ((text) => words.every((word) => text.includes(word)))(fold(pageText + '\n' + item.exact + '\n' + item.note))));
    if (!items.length) continue;
    items = recent ? [...items].sort((first, second) => second.t - first.t) : orderOnPage(items);
    groups.push({ key, page, items, latest: Math.max(...items.map((item) => item.t)) });
  }
  const name = (group) => customTitle(group.page.url) || group.page.title || group.page.url;
  return groups.sort(recent ? (first, second) => second.latest - first.latest : (first, second) => name(first).localeCompare(name(second), uiLang()));
}
// Draw the list again (the pages read, the box, the chips, the order). The selection stays on the same highlight, else
// at the same place; `select`: on that row; `page`: on that page's first highlight (a card's mark opened the dialog).
function drawHighlights({ select = null, page = '' } = {}) {
  const view = state.highlightsView;
  if (!view) return;
  const was = view.rows[view.selected];
  const total = Object.values(view.pages).reduce((sum, entry) => sum + entry.items.length, 0);
  view.groups = highlightGroups();
  view.rows = [];
  view.list.replaceChildren(...view.groups.map((group, i) => highlightsGroup(group, i)));
  view.count.textContent = String(total);
  view.empty.textContent = total ? translate('highlightsNoMatch') : translate('highlightsEmpty', { alt: IS_MAC ? '⌥' : 'Alt' });
  view.empty.hidden = view.rows.length > 0;
  view.copyAll.disabled = view.saveAll.disabled = !view.rows.length;
  view.chips.querySelectorAll('button').forEach((chip) => chip.setAttribute('aria-pressed', String(view.colors.has(chip.dataset.color))));
  let index = select;
  if (index === null && page) index = view.rows.findIndex((row) => row.key === page);
  if (index === null || index < 0) index = was ? view.rows.findIndex((row) => row.item.id === was.item.id) : 0;
  if (index < 0) index = view.selected;
  highlightsSelect(index, !!page || select !== null);
}
// A page: its head (icon, title, site, how many, when; its note, copy and save buttons), its note, its highlights.
function highlightsGroup(group, i) {
  const view = state.highlightsView;
  const { key, page, items } = group;
  const section = makeElement('div', 'highlights-page', null, 'highlights-page');
  section.setAttribute('role', 'group');
  const head = makeElement('div', 'highlights-page-head', null, 'highlights-page-head');
  const icon = makeElement('img', 'favicon', null, 'highlights-page-favicon');
  icon.src = favicon(page.url);
  icon.alt = '';
  const text = makeElement('div', 'highlights-page-text', null, 'highlights-page-text');
  const title = makeElement('button', 'highlights-page-title', customTitle(page.url) || page.title || hostOf(page.url) || translate('untitled'), 'highlights-page-title');
  title.type = 'button';
  title.id = 'highlights-page-' + i;
  title.title = translate('highlightsOpenPage') + '\n' + page.url;
  title.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) openHighlightAt({ page, item: null }); });
  section.setAttribute('aria-labelledby', title.id);
  const meta = makeElement('span', 'highlights-page-meta', null, 'highlights-page-meta');
  meta.append(makeElement('span', '', siteOf(page.url) || hostOf(page.url), 'highlights-page-site'), ' · ', makeElement('span', '', translate('highlightsCount', { count: page.items.length }), 'highlights-page-count'));
  text.append(title, meta);
  const actions = makeElement('div', 'highlights-page-actions', null, 'highlights-page-actions');
  const pageButton = (testid, iconName, label, action) => {
    const pageAction = makeElement('button', 'quick-button', null, testid);
    pageAction.type = 'button';
    pageAction.title = label;
    pageAction.setAttribute('aria-label', label);
    pageAction.append(svgOf(ICON[iconName]));
    pageAction.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) Promise.resolve(action(pageAction)).catch((error) => toast(translate('actionFailed'), error)); });
    return pageAction;
  };
  actions.append(
    pageButton('highlights-page-note-button', 'note', translate(noteAt(key) ? 'noteEdit' : 'noteAdd'), (anchor) => highlightsNote(page, anchor)),
    pageButton('highlights-page-copy', 'markdown', translate('highlightsCopyPage'), () => highlightsCopy([group])),
    pageButton('highlights-page-save', 'download', translate('highlightsSavePage'), () => highlightsSave([group])));
  head.append(icon, text, actions);
  const noteText = noteAt(key);
  const note = makeElement('p', 'highlights-page-note', null, 'highlights-page-note');
  note.append(svgOf(ICON.note), makeElement('span', '', noteText, 'highlights-page-note-text'));
  note.hidden = !noteText;
  section.append(head, note, ...items.map((item) => highlightsRow(view, key, page, item)));
  return section;
}
// A highlight: its text in its colour, its note, when; its buttons copy it with a link to it, and delete it.
function highlightsRow(view, key, page, item) {
  const entry = { key, page, item };
  const row = makeElement('div', 'highlights-item', null, 'highlights-item');
  entry.element = row;
  row.id = 'highlight-' + item.id;
  row.dataset.color = item.color;
  row.setAttribute('role', 'option');
  row.title = translate('highlightsOpenTip');
  const quote = makeElement('blockquote', 'highlights-item-text', item.exact, 'highlights-item-text');
  row.append(quote);
  if (item.note) {
    const note = makeElement('p', 'highlights-item-note', null, 'highlights-item-note');
    note.append(svgOf(ICON.note), makeElement('span', '', item.note, 'highlights-item-note-text'));
    row.append(note);
  }
  const foot = makeElement('div', 'highlights-item-foot', null, 'highlights-item-foot');
  foot.append(makeElement('span', 'highlights-item-ago', timeAgo(item.t / 1000) || '', 'highlights-item-ago'));
  const actions = makeElement('div', 'highlights-item-actions', null, 'highlights-item-actions');
  const copy = makeElement('button', 'quick-button', null, 'highlights-item-copy');
  copy.type = 'button';
  copy.title = translate('highlightCopyLink') + (IS_MAC ? ' (⌘C)' : ' (Ctrl+C)');
  copy.setAttribute('aria-label', translate('highlightCopyLink'));
  copy.append(svgOf(ICON.link));
  copy.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) highlightCopy(entry).catch((error) => toast(translate('copyFailed'), error)); });
  const remove = deleteButton(translate('highlightDelete'), 'highlights-item-delete', () => deleteHighlight(entry).catch((error) => toast(translate('actionFailed'), error)));
  remove.classList.add('quick-button');
  actions.append(copy, remove);
  foot.append(actions);
  row.append(foot);
  mouseOnly(row); // (its keys: Ctrl+C, Del)
  row.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) openHighlightAt(entry); });
  row.addEventListener('mousemove', () => { const index = view.rows.indexOf(entry); if (index >= 0 && index !== view.selected) highlightsSelect(index, false); });
  view.rows.push(entry);
  return row;
}
function highlightsSelect(i, scroll = true) {
  const view = state.highlightsView;
  if (!view || !view.rows.length) { if (view) { view.list.removeAttribute('aria-activedescendant'); view.find.removeAttribute('aria-activedescendant'); } return; }
  view.selected = Math.max(0, Math.min(view.rows.length - 1, i));
  view.rows.forEach((row, index) => row.element.setAttribute('aria-selected', String(index === view.selected)));
  const selected = view.rows[view.selected].element;
  view.list.setAttribute('aria-activedescendant', selected.id);
  view.find.setAttribute('aria-activedescendant', selected.id);
  if (scroll) selected.scrollIntoView({ block: 'nearest' });
}
// A colour chip: only that colour shown (with others chosen, those too); again: not any more.
function highlightsColor(color) {
  const view = state.highlightsView;
  if (!view) return;
  if (view.colors.has(color)) view.colors.delete(color); else view.colors.add(color);
  drawHighlights({ select: 0 });
}
// Go to the page (a highlight's row: scrolled to it, which is marked for a moment), in its tab when it is open, else in a new one.
async function openHighlightAt(entry) {
  if (state.done) return;
  try { await chrome.runtime.sendMessage({ type: MESSAGE.HIGHLIGHT, action: 'open', url: entry.page.url, id: entry.item ? entry.item.id : undefined }); } catch {}
  finish('switch');
}
// The page's note (the same note its cards show), written in the note card at `anchor`.
function highlightsNote(page, anchor) {
  const key = highlightKey(page.url);
  notePopover(page.url, anchor, {
    label: translate('noteTitle'), hint: translate('noteHint'), get: () => noteAt(key),
    set: async (text) => {
      state.notes = await setNote(page.url, text);
      const section = anchor.closest('[data-testid="highlights-page"]');
      const line = section && section.querySelector('[data-testid="highlights-page-note"]');
      if (line) { line.lastChild.textContent = noteAt(key); line.hidden = !noteAt(key); }
      anchor.title = translate(noteAt(key) ? 'noteEdit' : 'noteAdd');
      anchor.setAttribute('aria-label', anchor.title);
      redraw((entry) => !!entry.url && urlKey(entry.url) === key);
    },
  });
}
// Copy a highlight: its text, then a link that opens its page scrolled to it (a text fragment).
async function highlightCopy(entry) {
  const ok = await copyText(entry.item.exact + '\n' + textFragmentLink(entry.page.url, entry.item));
  if (state.highlightsView) state.highlightsView.find.focus({ preventScroll: true }); // (copyText's fallback put the focus in the search box behind)
  toast(translate(ok ? 'highlightLinkCopied' : 'copyFailed'));
}
// Pages' highlights shown (`groups`) as Markdown: each page linked, its note, its highlights quoted with a link to each.
const highlightsMarkdownOf = (groups) => highlightsMarkdown(groups.map((group) => ({ ...group.page, title: customTitle(group.page.url) || group.page.title, items: group.items })),
  Object.fromEntries(groups.map((group) => [group.key, noteAt(group.key)])));
async function highlightsCopy(groups) {
  if (!groups.length) return;
  const ok = await copyText(highlightsMarkdownOf(groups));
  if (state.highlightsView) state.highlightsView.find.focus({ preventScroll: true });
  toast(ok ? translate('highlightsCopied', { count: groups.reduce((sum, group) => sum + group.items.length, 0) }) : translate('copyFailed'));
}
function highlightsSave(groups) {
  if (!groups.length) return;
  const date = new Date();
  const day = [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
  const name = (groups.length === 1 ? safeFileName(customTitle(groups[0].page.url) || groups[0].page.title || hostOf(groups[0].page.url), 80) || 'highlights' : 'windowful-tabs-highlights-' + day) + '.md';
  saveFile(new Blob([highlightsMarkdownOf(groups)], { type: 'text/markdown' }), name);
  toast(translate('highlightsSaved', { name }));
}
// Delete a highlight (its bin, Del): off its page too, if it is open (highlighter.js follows the storage). Undo puts it back.
async function deleteHighlight(entry) {
  const removed = await removeHighlights(entry.page.url, [entry.item.id]);
  if (!removed.length) return;
  await refreshHighlights();
  toast(translate('highlightDeleted'), null, { label: translate('undo'), run: async () => { await restoreHighlights(entry.page.url, entry.page.title, removed); await refreshHighlights(); } });
}
// The highlights read again (changed here, on a page, or by a restore): the cards' marks, and the dialog when it is open.
async function refreshHighlights() {
  const pages = await getHighlights();
  if (state.done) return;
  const counts = highlightCounts(pages);
  const changed = JSON.stringify(counts) !== JSON.stringify(state.highlightCounts);
  state.highlightCounts = counts;
  if (state.highlightsView) { state.highlightsView.pages = pages; drawHighlights(); }
  if (changed) redraw();
}
function closeHighlights() {
  closePops();
  document.querySelectorAll('.highlights-view').forEach((element) => element.remove());
  state.highlightsView = null;
  updateInert();
  viewBack(byId('highlights-button')).focus({ preventScroll: true });
}
// While the dialog is open it has the keyboard (a menu or a card over it keeps its own). In the box the keys type, except
// ↑ ↓ PgUp PgDn Enter Esc (and Home / End, Del and Ctrl+C while it is empty). Typing anywhere goes to the box.
function highlightsKey(event) {
  const key = event.key, view = state.highlightsView;
  const target = event.target instanceof Element ? event.target : null;
  if (!view || (target && target.closest('.menu, .popover'))) return;
  if (MODIFIERS.has(key)) return;
  if (target && target.closest('button, .fancy-select') && (key === 'Enter' || key === ' ')) return; // its buttons press
  const inBox = target === view.find;
  const empty = !view.find.value;
  const ctrlPressed = event.ctrlKey || event.metaKey;
  const stop = () => { event.preventDefault(); event.stopPropagation(); };
  if (key === 'Escape') {
    stop();
    if (view.find.value) { view.find.value = ''; view.flushFind(); view.find.focus({ preventScroll: true }); return; }
    return closeHighlights();
  }
  const copyKey = ctrlPressed && !event.shiftKey && !event.altKey && event.code === 'KeyC' && (!inBox || empty || view.find.selectionStart === view.find.selectionEnd);
  const navigationKey = ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Enter'].includes(key) || ((key === 'Home' || key === 'End' || key === 'Delete') && (!inBox || empty)) || copyKey
    || (ctrlPressed && !event.shiftKey && !event.altKey && event.code === 'KeyZ' && (!inBox || empty));
  if (inBox && !navigationKey) return; // typing
  if (key === 'Tab') return;
  if (!inBox && key.length === 1 && key !== ' ' && !ctrlPressed && !event.altKey) { view.find.focus({ preventScroll: true }); return; } // typing goes to the box
  stop();
  if (key === 'Enter') view.flushFind(); // (what was just typed, found first)
  if (ctrlPressed && event.code === 'KeyZ') { if (!event.repeat) toastUndo(); return; }
  const entry = view.rows[view.selected];
  if (!entry) return;
  if (copyKey) { if (!event.repeat) highlightCopy(entry).catch((error) => toast(translate('copyFailed'), error)); return; }
  if (key === 'Delete' || (IS_MAC && event.metaKey && key === 'Backspace')) {
    if (event.repeat) return;
    if (!keysAllowed()) return finish('cancel');
    return deleteHighlight(entry).catch((error) => toast(translate('actionFailed'), error));
  }
  if (key === 'Enter') {
    if (!keysAllowed()) return finish('cancel');
    return openHighlightAt(entry);
  }
  if (key === 'Home') return highlightsSelect(0);
  if (key === 'End') return highlightsSelect(view.rows.length - 1);
  if (key === 'PageDown' || key === 'PageUp') return highlightsSelect(view.selected + (key === 'PageDown' ? 5 : -5));
  if (key === 'ArrowDown' || key === 'ArrowUp') return highlightsSelect(view.selected + (key === 'ArrowDown' ? 1 : -1));
}

// ---- Backup & Restore (in the menu): everything Windowful tabs keeps, downloaded as one zip (utils/backup.js), and back
// from the backup folder (or the zip). A restore only adds: what is here stays, nothing is made twice; the backup's
// notes go on the same pages and bookmarks. A dialog like Settings; after a restore it says what it did, per kind.
const backupOpen = () => !!document.querySelector('.backup-view');
// What a restore did, per kind, in that order (`label`: the kind's name).
const BACKUP_KINDS = [
  { key: 'bookmarks', label: 'backupKindBookmarks' }, { key: 'folders', label: 'backupKindFolders' }, { key: 'archive', label: 'backupKindArchive' },
  { key: 'notes', label: 'backupKindNotes' }, { key: 'titles', label: 'backupKindTitles' }, { key: 'bookmarkNotes', label: 'backupKindBookmarkNotes' }, { key: 'stars', label: 'backupKindStars' }, { key: 'snoozed', label: 'backupKindSnoozed' },
  { key: 'workspaces', label: 'backupKindWorkspaces' }, { key: 'highlights', label: 'backupKindHighlights' },
];
function openBackup() {
  closePops();
  closeDrawer(false);
  hideTip();
  document.querySelectorAll('.backup-view').forEach((node) => node.remove());
  const { back, panel } = viewDialog('backup-view', 'backup-overlay', 'backup-heading', closeBackup);
  const head = makeElement('div', 'archive-head', null, 'backup-header');
  const title = makeElement('h2', 'archive-title', translate('backupTitle'), 'backup-title');
  title.id = 'backup-heading';
  const x = makeElement('button', 'archive-close', null, 'backup-close');
  x.type = 'button';
  x.append(svgOf(ICON.close));
  x.title = translate('backupClose') + ' (Esc)';
  x.setAttribute('aria-label', translate('backupClose'));
  x.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) closeBackup(); });
  head.append(title, dialogSubtitle(translate('backupSubtitle'), 'backup-subtitle'), x);
  const body = makeElement('div', 'archive-body backup-body', null, 'backup-body');
  // back up
  const name = backupName();
  const out = makeElement('section', 'backup-section', null, 'backup-export');
  const exportButton = button('backup-export-button', translate('backupExport'), 'primary', () => exportBackup(exportButton).catch((error) => toast(translate('backupExportError'), error)));
  out.append(makeElement('h3', '', translate('backupExportHeading'), 'backup-export-title'), paragraph(translate('backupExportText', { name: name + '.zip' })), exportButton);
  // restore
  const importSection = makeElement('section', 'backup-section', null, 'backup-import');
  const folder = makeElement('input', 'fancy-select-native', null, 'backup-folder-input');
  folder.type = 'file';
  folder.webkitdirectory = true;
  folder.multiple = true;
  folder.tabIndex = -1;
  const zip = makeElement('input', 'fancy-select-native', null, 'backup-zip-input');
  zip.type = 'file';
  zip.accept = '.zip,application/zip';
  zip.tabIndex = -1;
  // The system's file dialog takes the focus: that is not the user leaving Windowful tabs (asking), until it closes.
  const choose = (input) => { asking = true; input.value = ''; input.click(); };
  for (const input of [folder, zip]) {
    input.addEventListener('cancel', () => { asking = false; window.focus(); });
    input.addEventListener('change', () => { asking = false; window.focus(); importBackup(input).catch(() => {}); });
  }
  const setLabel = makeElement('label', 'check', null, 'backup-settings-label');
  const setBox = makeElement('input', '', null, 'backup-settings');
  setBox.type = 'checkbox';
  setLabel.append(setBox, makeElement('span', '', translate('backupSettings'), 'backup-settings-text'));
  const row = makeElement('div', 'row', null, 'backup-import-buttons');
  row.append(button('backup-folder-button', translate('backupChooseFolder'), 'primary', () => choose(folder)), button('backup-zip-button', translate('backupChooseZip'), '', () => choose(zip)));
  const report = makeElement('div', 'backup-report', null, 'backup-report');
  report.hidden = true;
  importSection.append(makeElement('h3', '', translate('backupImportHeading'), 'backup-import-title'), paragraph(translate('backupImportText')), setLabel, row, folder, zip, report);
  body.append(out, importSection);
  panel.append(head, body);
  elements.app.append(back);
  state.backup = { back, x, setBox, report, busy: false };
  updateInert();
  exportButton.focus({ preventScroll: true });
}
function closeBackup() {
  document.querySelectorAll('.backup-view').forEach((node) => node.remove());
  state.backup = null;
  updateInert();
  viewBack(byId('backup-button')).focus({ preventScroll: true });
}
// The zip, downloaded (as the browser downloads: its own place, or where you choose).
async function exportBackup(button) {
  button.disabled = true;
  try {
    const { files, counts } = await makeBackup({ version: chrome.runtime.getManifest ? chrome.runtime.getManifest().version : '' });
    const name = backupName() + '.zip';
    saveFile(new Blob([zipFiles(files)], { type: 'application/zip' }), name);
    toast(translate('backupExported', { name, notes: counts.notes + counts.bookmarkNotes, stars: counts.stars, bookmarks: counts.bookmarks }));
  } finally { button.disabled = false; }
}
// A file made here, downloaded (as the browser downloads: its own place, or where you choose).
function saveFile(blob, name) {
  const url = URL.createObjectURL(blob);
  const anchor = makeElement('a', '', null, 'file-download');
  anchor.href = url;
  anchor.download = name;
  asking = true; // a "Save as" dialog may take the focus for a moment
  setTimeout(() => { if (document.hasFocus()) asking = false; }, 1500);
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
// The chosen folder's files (or the zip's), read and restored; what was done shown in the dialog.
async function importBackup(input) {
  const backup = state.backup;
  if (!backup || backup.busy || !input.files || !input.files.length) return;
  backup.busy = true;
  backup.report.hidden = false;
  backup.report.replaceChildren(makeElement('p', 'popover-fine-print', translate('backupWorking'), 'backup-working'));
  try {
    let files = null;
    const list = [...input.files];
    if (list.length === 1 && /\.zip$/i.test(list[0].name)) files = await unzipFiles(new Uint8Array(await list[0].arrayBuffer())).catch(() => null); // (not a zip, or a damaged one)
    else {
      files = new Map();
      for (const file of list) if (/\.json$/i.test(file.name) && file.size <= 50 * 1024 * 1024) files.set(file.webkitRelativePath || file.name, await file.text());
    }
    let data = null;
    try { if (files) data = readBackup(files); } catch { /* no backup in it */ }
    if (!data) { backup.report.replaceChildren(makeElement('p', 'popover-error', translate('backupBad'), 'backup-bad')); return; }
    const done = await restoreBackup(data, { settings: backup.setBox.checked });
    if (state.backup !== backup) return;
    const lines = BACKUP_KINDS.map(({ key, label }) => makeElement('li', '', translate('backupLine', { what: translate(label), added: done[key].added, updated: done[key].updated, skipped: done[key].skipped }), 'backup-report-line'));
    if (done.settings) lines.push(makeElement('li', '', translate('backupSettingsDone'), 'backup-report-settings'));
    const reportList = makeElement('ul', '', null, 'backup-report-list');
    reportList.append(...lines);
    backup.report.replaceChildren(makeElement('p', 'backup-done', translate('backupDone'), 'backup-done'), reportList);
    state.marks = null; // the search reads them again
    await reload();
    if (done.settings) { const preferences = await getPreferences(); state.preferences = preferences; await applySettings(preferences); render(); } // (all of them at once, as in Settings: the language, colours, Lite mode)
  } catch (error) {
    if (state.backup === backup) backup.report.replaceChildren(makeElement('p', 'popover-error', translate('backupError'), 'backup-error'));
    console.warn('[Windowful tabs] restore failed:', error && error.message);
  } finally { backup.busy = false; }
}
function backupKey(event) {
  const key = event.key;
  if (MODIFIERS.has(key)) return;
  if (key === 'Escape') { event.preventDefault(); event.stopPropagation(); return closeBackup(); }
  const target = event.target instanceof Element ? event.target : null;
  if (target && target.closest('.backup-view') && (key === 'Enter' || key === ' ') && target.matches('button, input')) return; // its buttons and box
  if (key === 'Tab') return;
  event.preventDefault(); // (nothing reaches the switcher behind it)
}

// ---- the browsing history (in the menu, Ctrl+H): Chrome's history over the switcher, newest
// first and by day, 50 pages at a time ("Show 50 more" at the bottom, or ↓ past the last one). A list of rows (or
// cards: the bar's layout button), each with its preview when Windowful tabs has one, else its icon. A click (Enter) opens
// a page (its tab, when one is open), a middle-click (Ctrl+Enter) opens it behind, Shift+click (Space) shows it big,
// its trash (Del) removes it from Chrome's history (Undo puts it back, as a visit now). Tick boxes (Ctrl+click,
// Ctrl+Space, Shift+click for a range, Ctrl+A) pick pages for the bar: open, copy, remove. ⋯ (a right-click, Shift+F10)
// has the rest. The box finds pages by title, site, address or their note, typos forgiven; the range keeps to a time.
const HISTORY_PAGE = 50;
const HISTORY_POOL = 5000; // the visits a search looks through (and what Chrome's own search finds further back)
const historyOpen = () => !!document.querySelector('.history');
const openable = (url) => /^(https?|file|ftp):/i.test(url || '');
const DAY = 864e5;
const RANGES = { all: 0, today: 'today', week: 7, month: 30 };
const rangeStart = (range) => { const rangeValue = RANGES[range]; if (!rangeValue) return 0; if (rangeValue === 'today') { const date = new Date(); date.setHours(0, 0, 0, 0); return date.getTime(); } return Date.now() - rangeValue * DAY; };
let historySequence = 0; // the rows' ids
let historyPool = null; // { start, list } the newest visits a search looks through, read once per open (and range)
// The newest `limit` pages Chrome has that Windowful tabs can open (chrome://… left out: a few more are asked for, so a page of
// the list is still 50), since `start`, and whether it has more. `text`: only the pages it finds, newest first, matched
// as the search box matches (typos forgiven) on their title, site, address and note (the note left on the page as a
// tab: a closed tab keeps it). `capped`: the search looked through its 5000 visits and there are more.
async function fetchHistory(limit, text = '', start = 0) {
  if (!chrome.history) return { items: [], more: false, capped: false };
  if (!text) {
    const ask = limit + HISTORY_PAGE;
    const searchResults = await chrome.history.search({ text: '', startTime: start, maxResults: ask });
    const items = searchResults.filter((x) => openable(x.url)).map(historyEntryOf);
    return { items: items.slice(0, limit), more: items.length > limit || searchResults.length >= ask, capped: false };
  }
  if (!historyPool || historyPool.start !== start) {
    historyPool = { start, list: chrome.history.search({ text: '', startTime: start, maxResults: HISTORY_POOL }).then((poolResults) => ({ all: poolResults.length, items: poolResults.filter((x) => openable(x.url)).map(historyEntryOf) })) };
  }
  const [pool, theirs] = await Promise.all([historyPool.list, chrome.history.search({ text, startTime: start, maxResults: 500 }).catch(() => [])]);
  const byUrl = new Map();
  for (const x of [...pool.items, ...theirs.filter((y) => openable(y.url)).map(historyEntryOf)]) if (!byUrl.has(x.url) || byUrl.get(x.url).t < x.t) byUrl.set(x.url, x);
  const found = [...byUrl.values()].filter((x) => matches(text, x.title, hostOf(x.url), x.url, noteOf(x.url), pageStatus(x.url, 'visited'))).sort((firstEntry, secondEntry) => secondEntry.t - firstEntry.t);
  return { items: found.slice(0, limit), more: found.length > limit, capped: pool.all >= HISTORY_POOL };
}
// A page of the history as an entry: what the rows, the menu and the big preview read.
const historyEntry = (x, previews) => ({
  kind: 'history', key: 'h' + (++historySequence), url: x.url, n: x.n || 0, preview: previews[normalizeUrl(x.url)] || null,
  item: { url: x.url, title: x.title || '', timestamp: x.t, session: null, fields: [[x.title || '', x.url]] },
});
// "Today", "Yesterday", or the day's date; and a time of day, in the language of the page.
function dayLabel(timestamp) {
  const date = new Date(timestamp), today = new Date();
  today.setHours(0, 0, 0, 0);
  const day = new Date(date);
  day.setHours(0, 0, 0, 0);
  const daysAgo = Math.round((today - day) / DAY);
  if (daysAgo === 0) return translate('historyToday');
  if (daysAgo === 1) return translate('historyYesterday');
  return date.toLocaleDateString(uiLang(), { weekday: 'long', day: 'numeric', month: 'long', year: date.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
}
// How long ago, short: "just now", "5m ago", "3h ago", "2d ago", "3w ago", "4 months ago", "1 year ago".
function agoShort(timestamp) {
  const seconds = Math.max(0, (Date.now() - timestamp) / 1000);
  if (!timestamp || seconds < 60) return translate('justNow');
  if (seconds < 3600) return translate('agoMinute', { n: Math.floor(seconds / 60) });
  if (seconds < 86400) return translate('agoHour', { n: Math.floor(seconds / 3600) });
  if (seconds < 7 * 86400) return translate('agoDay', { n: Math.floor(seconds / 86400) });
  if (seconds < 30 * 86400) return translate('agoWeek', { n: Math.floor(seconds / (7 * 86400)) });
  if (seconds < 365 * 86400) return translate('agoMonth', { count: Math.floor(seconds / (30 * 86400)) });
  return translate('agoYear', { count: Math.floor(seconds / (365 * 86400)) });
}
// A page's "last opened" tag: how long ago; hovering it shows the full date and time.
function agoTag(timestamp) {
  const tag = makeElement('span', 'tag history-ago', agoShort(timestamp), 'card-history-ago');
  tag.title = ''; // (not the row's tooltip: its own)
  tag.setAttribute('aria-label', translate('historyLastOpened') + ': ' + fullTime(timestamp));
  tag.addEventListener('mouseenter', () => showTip(tag, translate('historyLastOpened'), fullTime(timestamp), 'history-date-tooltip', DATE_TIP_DELAY_MILLISECONDS));
  tag.addEventListener('mouseleave', hideTipSoon);
  return tag;
}
const fullTime = (timestamp) => new Date(timestamp).toLocaleString(uiLang(), { dateStyle: 'medium', timeStyle: 'short' });
// A dialog that asks first: a title, a sentence, Cancel, and its actions ({ label, cls, fn, testid }).
function confirmDialog({ title, text, testid, actions }) {
  const box = makeElement('div', 'bookmark-form', null, testid);
  const heading = makeElement('h3', '', title, 'dialog-title');
  heading.id = 'dlg-title';
  const row = makeElement('div', 'row', null, testid + '-buttons');
  row.append(makeElement('span', 'grow', null, testid + '-spacer'), button(testid + '-cancel', translate('cancel'), 'quiet', closeDialog),
    ...actions.map((action) => button(action.testid, action.label, action.className || '', () => { closeDialog(); Promise.resolve(action.run()).catch((error) => toast(action.error || translate('actionFailed'), error)); })));
  box.append(heading, paragraph(text), row);
  showDialog('bookmark-edit', [box]);
  const main = row.querySelector('.primary, .danger');
  if (main) main.focus({ preventScroll: true });
}
async function openHistory() {
  closeDrawer(false);
  if (settingsOpen()) closeSettings(); // (Ctrl+H over Settings: the history comes in its place)
  if (backupOpen()) closeBackup(); // (and over Backup & Restore)
  closePops();
  closeBig();
  hideTip();
  state.dropdown.hidden = true;
  renderDropdown();
  if (archiveOpen()) closeArchive();
  if (bookmarksOpen()) closeBookmarks();
  if (highlightsOpen()) closeHighlights();
  historyPool = null; // read again: the history may have grown since
  const view = await getView().catch(() => ({}));
  if (state.done) return;
  document.querySelectorAll('.history').forEach((element) => element.remove());
  const { back, panel } = viewDialog('history', 'history-overlay', 'history-heading', closeHistory);
  const head = makeElement('div', 'archive-head', null, 'history-header');
  const title = makeElement('h2', 'archive-title', translate('historyTitle'), 'history-title');
  title.id = 'history-heading';
  const count = makeElement('span', 'count-badge', '', 'history-count');
  title.append(count);
  const x = makeElement('button', 'archive-close', null, 'history-close');
  x.type = 'button';
  x.append(svgOf(ICON.close));
  x.title = translate('historyClose') + ' (Esc)';
  x.setAttribute('aria-label', translate('historyClose'));
  x.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) closeHistory(); });
  head.append(title, dialogSubtitle(translate('historySubtitle'), 'history-subtitle'), x);
  // the bar: the search box (it waits for a pause in typing), the range, the layout, Clear browsing data; with pages
  // picked, how many and what can be done to them
  const tools = makeElement('div', 'bookmarks-view-tools', null, 'history-tools');
  const find = searchField('history-search', translate('historySearch'), translate('historySearchAria'));
  find.input.setAttribute('aria-controls', 'history-list');
  let findTimer = null;
  find.input.addEventListener('input', () => { clearTimeout(findTimer); findTimer = setTimeout(() => { findTimer = null; findHistory(find.input.value.trim()).catch(() => {}); }, 180); });
  // The search the box still waits to run, at once (Enter right after typing opens what it finds); null if none waits.
  const flushFind = () => { if (!findTimer) return null; clearTimeout(findTimer); findTimer = null; return findHistory(find.input.value.trim()).catch(() => {}); };
  const range = makeElement('select', '', null, 'history-range');
  range.setAttribute('aria-label', translate('historyRangeAria'));
  for (const { v: value, label } of [{ v: 'all', label: 'historyRangeAll' }, { v: 'today', label: 'historyRangeToday' }, { v: 'week', label: 'historyRangeWeek' }, { v: 'month', label: 'historyRangeMonth' }]) {
    const option = makeElement('option', '', translate(label), 'history-range-option');
    option.value = value;
    range.append(option);
  }
  range.value = RANGES[view.historyRange] !== undefined ? view.historyRange : 'all';
  range.addEventListener('change', () => { updateView({ historyRange: range.value }).catch(() => {}); refreshHistory().catch(() => {}); });
  const layout = makeElement('button', 'chip', null, 'history-layout');
  layout.type = 'button';
  layout.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) setHistoryLayout(state.historyView.layout === 'list' ? 'grid' : 'list'); });
  const clear = makeElement('button', 'action', null, 'history-clear-data');
  clear.type = 'button';
  clear.append(svgOf(ICON.eraser), makeElement('span', '', translate('historyClearData'), 'history-clear-data-label'));
  clear.title = browserPage('clearData') || '';
  clear.hidden = !browserPage('clearData'); // (Firefox lets no extension open its privacy settings)
  clear.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) chromePage(browserPage('clearData'))(); });
  const selectionBar = makeElement('div', 'bookmarks-view-selected', null, 'history-selection');
  const selectedCount = makeElement('span', '', '', 'history-selected');
  const picked = () => state.historyView.items.filter((entry) => state.historyView.picked.has(entry.key));
  selectionBar.append(selectedCount,
    button('history-open-selected', translate('historyOpenSelect'), 'small', () => historyBehindMany(picked()).catch((error) => toast(translate('actionFailed'), error))),
    button('history-copy-selected', translate('actionCopy'), 'small', () => copyLinks(picked().map((entry) => ({ title: entry.item.title, url: entry.url })), 'plain').catch((error) => toast(translate('copyFailed'), error))),
    button('history-remove-selected', translate('historyRemoveSelect'), 'small danger', () => removeHistory(picked()).catch((error) => toast(translate('historyRemoveError'), error))),
    button('history-clear-selected', translate('bookmarksViewClearSelect'), 'small quiet', () => { state.historyView.picked.clear(); syncHistory(); }));
  tools.append(find.box, range, layout, clear, selectionBar);
  const notice = makeElement('p', 'history-note', translate('historyPoolNote', { count: HISTORY_POOL }), 'history-pool-note');
  notice.hidden = true;
  const body = makeElement('div', 'archive-body', null, 'history-body');
  const list = makeElement('div', '', null, 'history-grid');
  list.id = 'history-list';
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-labelledby', 'history-heading');
  list.setAttribute('aria-multiselectable', 'true');
  const more = makeElement('button', 'button history-more', null, 'history-more');
  more.type = 'button';
  more.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) moreHistory().catch((error) => toast(translate('actionFailed'), error)); });
  const empty = makeElement('p', 'empty', '', 'history-empty');
  body.append(notice, empty, list, more);
  panel.append(head, tools, body);
  elements.app.append(back);
  state.historyView = { items: [], limit: HISTORY_PAGE, more: false, selected: 0, back, list, body, count, moreButton: more, empty, x, query: '', find: find.input, picked: new Set(), anchor: -1, flushFind,
    layout: view.historyLayout === 'grid' ? 'grid' : 'list', range, layoutButton: layout, selectionBar, selectedCount, notice };
  fancySelect(range);
  // Reaching the bottom of the list loads the next 50 by itself ("Show 50 more" is there, and stays for the keyboard).
  state.historyView.observer = new IntersectionObserver((seen) => {
    const historyView = state.historyView;
    if (historyView && seen.some((x) => x.isIntersecting) && historyView.more && !historyView.busy) moreHistory({ select: false }).catch(() => {}); // (scrolled to: the selection stays)
  }, { root: body, rootMargin: '0px 0px 240px 0px' });
  state.historyView.observer.observe(more);
  updateInert();
  find.input.focus({ preventScroll: true });
  find.input.select();
  await refreshHistory({ keepQ: true });
}
// The list again from the top: the newest 50 pages for the box's text and the range (the rows shown are dropped).
async function refreshHistory({ keepQ = false } = {}) {
  const historyView = state.historyView;
  if (!historyView) return;
  const query = keepQ ? historyView.query : historyView.find.value.trim();
  historyView.query = query;
  historyView.limit = HISTORY_PAGE;
  const result = await fetchHistory(historyView.limit, query, rangeStart(historyView.range.value)).catch(() => ({ items: [], more: false, capped: false }));
  const previews = await readPreviews(result.items.map((x) => x.url)).catch(() => ({}));
  if (state.historyView !== historyView || historyView.query !== query) return; // typed on meanwhile
  historyView.items = [];
  historyView.picked.clear();
  historyView.anchor = -1; // (a Shift+click range starts again in the new list)
  historyView.list.replaceChildren();
  historyView.more = result.more;
  historyView.notice.hidden = !(query && result.capped);
  addHistory(result.items, previews);
  historySelect(0, false);
  historyView.body.scrollTop = 0;
}
// The search box's text: the list starts again with the newest 50 pages that have it. (The box starts empty each
// time the history opens: a search is for now, not for next time.)
async function findHistory(query) {
  const historyView = state.historyView;
  if (!historyView || query === historyView.query) return;
  historyView.find.value = historyView.find.value.trim() === query ? historyView.find.value : query;
  await refreshHistory();
}
// Rows (or cards) for these pages, the ones not shown yet, at the end, under a heading for each new day.
function addHistory(items, previews) {
  const historyView = state.historyView;
  const have = new Set(historyView.items.map((entry) => entry.url));
  const add = items.filter((x) => !have.has(x.url)).map((x) => historyEntry(x, previews));
  let day = historyView.items.length ? dayLabel(historyView.items[historyView.items.length - 1].item.timestamp) : '';
  for (const entry of add) {
    const dayText = dayLabel(entry.item.timestamp);
    if (dayText !== day) { historyView.list.append(makeElement('h3', 'history-day', dayText, 'history-day')); day = dayText; }
    historyView.items.push(entry);
    historyView.list.append(historyItem(entry));
  }
  syncHistory();
  return add;
}
function syncHistory() {
  const historyView = state.historyView;
  historyView.list.className = historyView.layout === 'grid' ? 'grid' + (state.cardSize === 'default' ? '' : ' ' + state.cardSize) + ' history-grid' : 'history-list';
  historyView.back.classList.toggle('picking', historyView.picked.size > 0);
  historyView.count.textContent = historyView.more ? translate('historyShown', { count: historyView.items.length }) : String(historyView.items.length);
  historyView.empty.textContent = translate(!chrome.history ? 'historyNone' : historyView.query ? 'historyNoMatch' : 'historyEmpty');
  historyView.empty.hidden = historyView.items.length > 0;
  historyView.list.hidden = !historyView.items.length;
  historyView.moreButton.hidden = !historyView.more;
  historyView.moreButton.textContent = translate('historyMore', { count: HISTORY_PAGE });
  const other = historyView.layout === 'list' ? translate('historyGrid') : translate('historyList'); // the look a press switches to
  historyView.layoutButton.replaceChildren(svgOf(ICON[historyView.layout === 'list' ? 'cards' : 'sort']), makeElement('span', '', other, 'history-layout-label'));
  historyView.layoutButton.setAttribute('aria-label', other);
  historyView.selectionBar.hidden = !historyView.picked.size;
  historyView.selectedCount.textContent = translate('bookmarksViewSelected', { count: historyView.picked.size });
  for (const entry of historyView.items) {
    const on = historyView.picked.has(entry.key);
    entry.element.classList.toggle('picked', on);
    entry.element.setAttribute('aria-checked', String(on));
    const box = entry.element.querySelector('[data-testid="history-pick"]');
    if (box) { box.classList.toggle('on', on); box.setAttribute('aria-checked', String(on)); }
  }
}
// Rows or cards (the bar's layout button; remembered): the rows drawn again in the other look.
function setHistoryLayout(layout) {
  const historyView = state.historyView;
  historyView.layout = layout;
  updateView({ historyLayout: layout }).catch(() => {});
  const items = historyView.items;
  historyView.items = [];
  historyView.list.replaceChildren();
  let day = '';
  for (const entry of items) {
    const dayText = dayLabel(entry.item.timestamp);
    if (dayText !== day) { historyView.list.append(makeElement('h3', 'history-day', dayText, 'history-day')); day = dayText; }
    historyView.items.push(entry);
    historyView.list.append(historyItem(entry));
  }
  syncHistory();
  historySelect(historyView.selected, false);
}
// "Show 50 more": the next 50 visits, under the ones shown (the page stays where it was).
// `select`: the first of them is selected (↓ past the last page, "Show 50 more"), not when they come by scrolling.
async function moreHistory({ select = true } = {}) {
  const historyView = state.historyView;
  if (!historyView || historyView.busy || !historyView.more) return;
  historyView.busy = true;
  historyView.moreButton.disabled = true;
  try {
    historyView.limit += HISTORY_PAGE;
    const query = historyView.query;
    const result = await fetchHistory(historyView.limit, query, rangeStart(historyView.range.value));
    const previews = await readPreviews(result.items.map((x) => x.url)).catch(() => ({}));
    if (state.historyView !== historyView || !historyOpen() || historyView.query !== query) return;
    historyView.more = result.more;
    const first = historyView.items.length;
    const add = addHistory(result.items, previews);
    if (add.length && select) historySelect(first, false);
    if (historyView.moreButton.hidden && document.activeElement === historyView.moreButton) historyView.find.focus({ preventScroll: true });
  } finally {
    historyView.busy = false;
    historyView.moreButton.disabled = false;
    // still in view after these (a tall window): watched again, so the next 50 come too
    if (historyView.observer && historyView.more) { historyView.observer.unobserve(historyView.moreButton); historyView.observer.observe(historyView.moreButton); }
  }
}
// What a page says about itself: where it is, when it was last visited, how often (the tooltip; the big preview).
const historyInformation = (entry) => [entry.url, translate('historyLastVisit', { time: fullTime(entry.item.timestamp) }), translate('historyVisits', { count: entry.n || 1 })];
// (the history's rows no longer show the time of day: their "last opened" tag says how long ago, its tooltip when)
// A page as a row (the list) or a card (the grid): its tick box, its picture, its title, site and time, its note,
// and its buttons (note, big preview, remove, ⋯).
function historyItem(entry) {
  const historyView = state.historyView, item = entry.item, query = historyView.query;
  const title = item.title || hostOf(item.url) || translate('untitled');
  entry.info = historyInformation(entry);
  const pick = makeElement('button', 'bookmarks-view-pick', null, 'history-pick');
  pick.type = 'button';
  pick.setAttribute('role', 'checkbox');
  pick.setAttribute('aria-checked', 'false');
  pick.setAttribute('aria-label', translate('bookmarksViewSelect'));
  pick.append(svgOf(ICON.check));
  pick.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) historyPick(entry, { range: event.shiftKey }); });
  const quickButton = (testid, icon, label, action, className = '') => {
    const buttonElement = makeElement('button', 'quick-button' + className, null, testid);
    buttonElement.type = 'button';
    buttonElement.title = label;
    buttonElement.setAttribute('aria-label', label);
    buttonElement.append(svgOf(ICON[icon]));
    buttonElement.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) { historySelect(historyView.items.indexOf(entry), false); action(buttonElement); } });
    return buttonElement;
  };
  const bigButton = quickButton('quick-big', 'expand', translate('historyBig') + ' (Space)', () => openBig(entry));
  const more = quickButton('quick-more', 'more', translate('cardMenu'), (anchorButton) => historyMenu(entry, { anchor: anchorButton }));
  more.setAttribute('aria-haspopup', 'menu');
  const remove = deleteButton(translate('historyRemove'), 'card-history-remove', () => removeHistory([entry]).catch((error) => toast(translate('historyRemoveError'), error)));
  const titleElement = makeElement('span', historyView.layout === 'list' ? 'bookmarks-view-title' : 'title', null, 'card-title');
  titleElement.append(query ? highlight(title, query) : title);
  const note = noteOf(item.url);
  let element;
  if (historyView.layout === 'list') {
    element = makeElement('div', 'bookmarks-view-row mark histrow', null, 'card-history');
    const picture = makeElement('div', 'bookmarks-view-picture' + (entry.preview ? '' : ' bare'), null, entry.preview ? 'card-thumb' : 'card-no-preview');
    const image = makeElement('img', entry.preview ? 'shot' : 'favicon', null, entry.preview ? 'card-preview' : 'card-tile-favicon');
    image.src = entry.preview ? entry.preview.img : favicon(item.url);
    image.alt = '';
    picture.append(image);
    const text = makeElement('div', 'bookmarks-view-text', null, 'card-text');
    const titleRow = makeElement('span', 'bookmarks-view-title-line', null, 'card-history-title-row');
    titleRow.append(titleElement, agoTag(item.timestamp));
    const subtitle = makeElement('span', 'bookmarks-view-subtitle', null, 'card-history-subtitle');
    subtitle.append(query ? highlight(siteOf(item.url) || item.url, query) : siteOf(item.url) || item.url);
    text.append(titleRow, subtitle);
    if (note) { const noteElement = makeElement('span', 'bookmarks-view-note', null, 'card-history-note'); noteElement.append(query ? highlight(note, query) : note); text.append(noteElement); }
    const actionsRow = makeElement('div', 'bookmarks-view-actions', null, 'card-quick-actions');
    const noteButtonElement = noteButton(entry);
    actionsRow.append(noteButtonElement, bigButton, remove, more);
    remove.classList.add('quick-button');
    element.append(pick, picture, text, actionsRow);
  } else {
    element = makeElement('div', 'card', null, 'card-history');
    const head = makeElement('div', 'head', null, 'card-head');
    const faviconImage = makeElement('img', 'favicon', null, 'card-favicon');
    faviconImage.src = favicon(item.url);
    faviconImage.alt = '';
    head.append(pick, faviconImage, titleElement, agoTag(item.timestamp), headButtons(remove));
    const quick = makeElement('div', 'quick', null, 'card-quick-actions');
    quick.append(noteButton(entry), bigButton, more);
    const thumb = entry.preview ? thumbFor(entry, { label: '' }) : thumbFor(entry, { bare: true });
    thumb.append(quick);
    element.append(head, thumb);
  }
  element.id = 'history-' + entry.key;
  element.setAttribute('role', 'option');
  element.setAttribute('aria-selected', 'false');
  element.setAttribute('aria-checked', 'false');
  element.title = translate('historyOpenTip', { title }) + '\n' + entry.info.join('\n');
  entry.element = entry.card = element;
  mouseOnly(element); // the keyboard has Enter, Space, Del, Ctrl+Space and the menu (Shift+F10)
  element.addEventListener('click', (event) => {
    event.stopPropagation();
    if (!pointerAllowed()) return;
    const i = historyView.items.indexOf(entry);
    if (event.ctrlKey || event.metaKey) return historyPick(entry);
    if (event.shiftKey) { if (historyView.picked.size) return historyPick(entry, { range: true }); historySelect(i, false); return openBig(entry); }
    openPage(item.url);
  });
  onMiddleClick(element, () => historyBehind(item).catch((error) => toast(translate('actionFailed'), error)));
  element.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (!pointerAllowed()) return;
    historySelect(historyView.items.indexOf(entry), false);
    historyMenu(entry, { at: { x: event.clientX, y: event.clientY } });
  });
  return element;
}
// Tick a page, or (`range`) every page from the last one ticked to it.
function historyPick(entry, { range = false } = {}) {
  const historyView = state.historyView;
  const i = historyView.items.indexOf(entry);
  if (range && historyView.anchor >= 0 && historyView.anchor < historyView.items.length) {
    const [start, end] = historyView.anchor < i ? [historyView.anchor, i] : [i, historyView.anchor];
    for (let index = start; index <= end; index++) historyView.picked.add(historyView.items[index].key);
  } else if (historyView.picked.has(entry.key)) historyView.picked.delete(entry.key);
  else historyView.picked.add(entry.key);
  historyView.anchor = i;
  historySelect(i, false);
  syncHistory();
  elements.live.textContent = translate('bookmarksViewSelected', { count: historyView.picked.size });
}
function historySelect(i, scroll = true) {
  const historyView = state.historyView;
  if (!historyView || !historyView.items.length) return;
  historyView.selected = Math.max(0, Math.min(historyView.items.length - 1, i));
  historyView.items.forEach((entry, index) => entry.element.setAttribute('aria-selected', String(index === historyView.selected)));
  const it = historyView.items[historyView.selected].element;
  historyView.list.setAttribute('aria-activedescendant', it.id);
  historyView.find.setAttribute('aria-activedescendant', it.id);
  if (scroll) it.scrollIntoView({ block: 'nearest' });
}
function closeHistory() {
  closePops();
  if (state.historyView && state.historyView.observer) state.historyView.observer.disconnect();
  if (state.historyView) state.historyView.find.value = ''; // (a search still waiting then finds no history to run in)
  document.querySelectorAll('.history').forEach((element) => element.remove());
  state.historyView = null;
  updateInert();
  viewBack(byId('history-button')).focus({ preventScroll: true }); // back to what opened it
}
// Out of Chrome's history (every visit to them), and off the list here; the search forgets them too. Undo puts them
// back (as a visit now: Chrome can't bring the old visits back).
async function removeHistory(entries) {
  const historyView = state.historyView;
  entries = entries.filter(Boolean);
  if (!entries.length) return;
  for (const entry of entries) await chrome.history.deleteUrl({ url: entry.url });
  forgetHistory(entries.map((entry) => entry.url));
  if (historyView && state.historyView === historyView) {
    const first = Math.min(...entries.map((entry) => historyView.items.indexOf(entry)).filter((i) => i >= 0));
    for (const entry of entries) {
      const i = historyView.items.indexOf(entry);
      if (i >= 0) historyView.items.splice(i, 1);
      historyView.picked.delete(entry.key);
      entry.element.remove();
    }
    historyView.list.querySelectorAll('.history-day').forEach((dayHeading) => { const next = dayHeading.nextElementSibling; if (!next || next.classList.contains('history-day')) dayHeading.remove(); }); // a day left empty
    syncHistory();
    historySelect(Math.min(Number.isFinite(first) ? first : 0, historyView.items.length - 1), false);
  }
  const pages = entries.map((entry) => ({ url: entry.url, title: entry.item.title, t: entry.item.timestamp }));
  toast(translate('historyRemovedCount', { count: entries.length }), null, { label: translate('undo'), run: () => unremoveHistory(pages) });
}
// What the search and the history list keep, without these addresses.
function forgetHistory(urls) {
  const gone = new Set(urls.map(urlKey));
  if (state.history) state.history = state.history.filter((x) => !gone.has(urlKey(x.url)));
  if (historyPool) historyPool = { ...historyPool, list: historyPool.list.then((pool) => ({ ...pool, items: pool.items.filter((x) => !gone.has(urlKey(x.url))) })) };
  if (state.historyQuery && state.historyQuery.items) state.historyQuery = { ...state.historyQuery, items: state.historyQuery.items.filter((x) => !gone.has(urlKey(x.url))) };
}
async function unremoveHistory(pages) {
  for (const page of pages) {
    // A title and the time of the visit, where Chrome takes them; else only the address (a Chrome that doesn't know
    // those refuses the call itself, before it returns: hence try, not .catch).
    try { await chrome.history.addUrl({ url: page.url, title: page.title, visitTime: page.t }); }
    catch { try { await chrome.history.addUrl({ url: page.url }); } catch {} }
  }
  historyPool = null;
  state.history = null;
  toast(translate('historyRestoredCount', { count: pages.length }));
  if (historyOpen()) await refreshHistory();
}
// Open pages of the history behind Windowful tabs, which stays (the new tabs join the open ones).
async function historyBehind(item) {
  await reopenPage(item, { active: false });
  toast(translate('openedCount', { count: 1 }));
  await reload();
}
async function historyBehindMany(entries) {
  for (const entry of entries) await chrome.tabs.create({ url: entry.url, windowId: CONTEXT.sourceWindow, active: false });
  if (state.historyView) { state.historyView.picked.clear(); syncHistory(); }
  toast(translate('openedCount', { count: entries.length }));
  await reload();
}
// "More from this site": the search box set to the page's site.
function historyMoreFrom(entry) {
  const historyView = state.historyView;
  const host = hostOf(entry.url).replace(/^www\./, '');
  if (!historyView || !host) return;
  historyView.find.value = host;
  historyView.find.focus({ preventScroll: true });
  findHistory(host).catch(() => {});
}
// "Remove all from this site": every visit to its site's pages, after saying how many (Undo puts them back).
async function historyForgetSite(entry) {
  const host = hostOf(entry.url);
  if (!host) return;
  const searchResults = await chrome.history.search({ text: host.replace(/^www\./, ''), startTime: 0, maxResults: 100000 });
  const pages = searchResults.filter((x) => hostOf(x.url) === host);
  if (!pages.length) return;
  confirmDialog({
    title: translate('historyForgetSiteTitle', { site: host.replace(/^www\./, '') }), text: translate('historyForgetSiteText', { count: pages.length }), testid: 'history-forget-site',
    actions: [{ label: translate('historyRemove'), className: 'danger', testid: 'history-forget-site-ok', error: translate('historyRemoveError'), run: async () => {
      for (const page of pages) await chrome.history.deleteUrl({ url: page.url });
      forgetHistory(pages.map((page) => page.url));
      if (historyOpen()) await refreshHistory();
      const back = pages.map((page) => ({ url: page.url, title: page.title || '', t: page.lastVisitTime || Date.now() }));
      toast(translate('historyRemovedCount', { count: pages.length }), null, { label: translate('undo'), run: () => unremoveHistory(back) });
    } }],
  });
}
// A page's ⋯ (a right-click, Shift+F10): everything a page can have done to it.
function historyMenu(entry, { anchor = null, at = null } = {}) {
  const item = entry.item, card = entry.element;
  if (!card || !card.isConnected) return;
  if (at) anchor = card;
  else if (!anchor) {
    const more = card.querySelector('[data-testid="quick-more"]');
    anchor = more && more.getClientRects().length ? more : card;
  }
  const historyView = state.historyView;
  const pages = [{ title: item.title, url: item.url }];
  // (its shortcuts, as the search box takes them: historyKey)
  const items = menuGroups([
    { icon: 'goto', label: translate('historyOpen'), hint: 'Enter', run: () => openPage(item.url) },
    { icon: 'window', label: translate('historyNewWindow'), error: translate('actionFailed'), run: () => reopenInWindow(item) },
    { icon: 'tab', label: translate('historyBehind'), hint: 'Control+Enter', error: translate('actionFailed'), run: () => historyBehind(item) },
    { icon: 'expand', label: translate('historyBig'), run: () => openBig(entry) },
  ], [
    { icon: 'star', label: translate(isStarred(item.url) ? 'unstar' : 'star'), run: () => star(entry) },
    noteItem(item.url, card),
    copyItem(pages),
    snoozeItem([], anchor, (when) => snoozeClosed(item, when)),
    { icon: 'archive', label: translate('tabArchive'), error: translate('errorArchive'), run: () => archiveClosed(item) },
    { icon: 'bookmark', label: translate('markMenu'), error: translate('markError'), run: () => bookmarkDialog(pages) },
  ], [
    { icon: 'check', label: translate(historyView.picked.has(entry.key) ? 'bookmarksViewUnselect' : 'bookmarksViewSelect'), hint: 'Control+Space', run: () => historyPick(entry) },
    { icon: 'globe', label: translate('historyMoreFrom'), run: () => historyMoreFrom(entry) },
  ], [
    { icon: 'trash', label: translate('historyRemove'), danger: true, error: translate('historyRemoveError'), run: () => removeHistory([entry]) },
    { icon: 'trash', label: translate('historyForgetSite'), danger: true, error: translate('historyRemoveError'), run: () => historyForgetSite(entry) },
  ]);
  menu(anchor, items, { back: historyView.find, at });
}
// While the history is open it has the keyboard (a menu, a small card or a dialog over it keeps its own keys). In
// the search box the keys type, except ↑ ↓ PgUp PgDn (and Home / End while it is empty), Enter, Ctrl+Enter,
// Ctrl+Space, Shift+F10 and Esc. Out of it, Space shows a page big and Del removes the ticked pages or the selected one.
// Esc empties the box first, then unticks, then closes. Typing anywhere goes to the box.
function historyKey(event) {
  const key = event.key, historyView = state.historyView;
  const target = event.target instanceof Element ? event.target : null;
  if (!historyView || (target && target.closest('.menu, .popover'))) return;
  if (MODIFIERS.has(key)) return;
  if (target && target.closest('.history-more, .bookmarks-view-tools button, .bookmarks-view-tools .fancy-select') && (key === 'Enter' || key === ' ')) return; // its buttons press
  const inBox = target === historyView.find;
  const empty = !historyView.find.value;
  const ctrlPressed = event.ctrlKey || event.metaKey;
  const stop = () => { event.preventDefault(); event.stopPropagation(); };
  if (key === 'Escape') {
    stop();
    if (historyView.find.value) { historyView.find.value = ''; findHistory('').catch(() => {}); historyView.find.focus({ preventScroll: true }); return; }
    if (historyView.picked.size) { historyView.picked.clear(); syncHistory(); return; }
    return closeHistory();
  }
  const navigationKey = ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Enter'].includes(key) || ((key === 'Home' || key === 'End') && (!inBox || empty))
    || (key === ' ' && ctrlPressed) || (key === 'F10' && event.shiftKey) || key === 'ContextMenu' || (ctrlPressed && key.toLowerCase() === 'a' && (!inBox || empty));
  if (inBox && !navigationKey) return; // typing
  if (!inBox && key.length === 1 && key !== ' ' && !ctrlPressed && !event.altKey) { historyView.find.focus({ preventScroll: true }); return; } // typing goes to the box
  stop();
  const waiting = key === 'Enter' && historyView.flushFind();
  if (waiting) { waiting.then(() => { if (state.historyView === historyView) historyKey(event); }); return; } // the search typed first, then its first page
  if (ctrlPressed && !event.shiftKey && !event.altKey && event.code === 'KeyZ') { if (!event.repeat) toastUndo(); return; }
  if (!historyView.items.length) return;
  const entry = historyView.items[historyView.selected];
  if (ctrlPressed && key.toLowerCase() === 'a') { historyView.items.forEach((x) => historyView.picked.add(x.key)); syncHistory(); elements.live.textContent = translate('bookmarksViewSelected', { count: historyView.picked.size }); return; }
  if (key === ' ' && ctrlPressed) return historyPick(entry);
  if (key === 'Delete' || (IS_MAC && event.metaKey && key === 'Backspace')) {
    if (event.repeat) return;
    if (!keysAllowed()) return finish('cancel');
    return removeHistory(historyView.picked.size ? historyView.items.filter((x) => historyView.picked.has(x.key)) : [entry]).catch((error) => toast(translate('historyRemoveError'), error));
  }
  if (key === 'Enter') {
    if (!keysAllowed()) return finish('cancel');
    if (ctrlPressed) return historyBehind(entry.item).catch((error) => toast(translate('actionFailed'), error)); // Ctrl+Enter: behind, Windowful tabs stays
    return openPage(entry.url);
  }
  if (key === ' ') return openBig(entry);
  if (key === 'ContextMenu' || (key === 'F10' && event.shiftKey)) { if (!event.repeat) historyMenu(entry); return; }
  if (key === 'Home') return historySelect(0);
  if (key === 'End') return historySelect(historyView.items.length - 1);
  if (key === 'PageDown' || key === 'PageUp') return historySelect(historyView.selected + (key === 'PageDown' ? 10 : -10));
  const grid = historyView.layout === 'grid';
  if (key === 'ArrowRight' || key === 'ArrowLeft') { if (grid) historySelect(historyView.selected + ahead(key)); return; }
  if (key === 'ArrowDown' || key === 'ArrowUp') {
    const down = key === 'ArrowDown';
    const j = grid && !inBox ? cardToward(historyView.items.map((x) => x.element), historyView.selected, down ? 1 : -1) : historyView.selected + (down ? 1 : -1) < historyView.items.length ? historyView.selected + (down ? 1 : -1) : -1;
    if (j >= 0) historySelect(j);
    else if (down && historyView.more) moreHistory().catch(() => {}); // past the last one: the next 50
  }
}

// A search box in the history's and the bookmarks' bar: a magnifier and the field. { box, input }.
function searchField(testid, placeholder, aria) {
  const box = makeElement('label', 'bookmarks-view-search', null, testid + '-box');
  box.append(svgOf(ICON.zoom));
  const input = makeElement('input', '', null, testid);
  input.type = 'search';
  input.placeholder = placeholder;
  input.setAttribute('aria-label', aria);
  input.autocomplete = 'off';
  input.spellcheck = false;
  box.append(input);
  return { box, input };
}

// ---- the bookmarks (the bookmark button after History, Ctrl+Shift+O): every Chrome bookmark as a tree, over the
// switcher as the history is. A folder opens and closes (click, ← →, * for all beside it); a bookmark shows its
// preview (or its icon), its address and its note. A click (Enter) opens it, a middle-click (Ctrl+Enter) behind,
// Shift+click (Space) shows it big. Tick boxes (Ctrl+click, Ctrl+Space, Shift+click for a range, Ctrl+A) pick
// bookmarks and folders for the bar: open, move, copy, delete. A row's buttons: its note (a bookmark's own: kept by
// the bookmark, not by its address, so a tab's note is another thing), big preview, Edit (F2), Delete (Del), ⋯. Drag
// rows to move them (Ctrl+↑ ↓ moves the selected one). Every change has Undo. The box at the top finds bookmarks by
// name, site, address or note, folders by name, typos forgiven; Duplicates shows only the addresses bookmarked more
// than once. What is open, the selected row and the search come back next time.
const bookmarksOpen = () => !!document.querySelector('.bookmarks-view');
const bookmarkNoteOf = (id) => ((state.bookmarkNotes || {})[id] || {}).n || '';
const BOOKMARKS_VIEW_CONFIRM = 15; // opening more tabs than this at once asks first (as Chrome does); deleting 10 bookmarks or more too
const BOOKMARKS_VIEW_CONFIRM_DELETE = 10;
const BOOKMARKS_VIEW_EAGER = 80; // the rows whose previews are read at once (the others when they scroll into view)
let bookmarksViewObserver = null;
async function openBookmarks() {
  closeDrawer(false);
  if (!chrome.bookmarks) return toast(translate('dropdownNoMarks'));
  if (settingsOpen()) closeSettings();
  if (backupOpen()) closeBackup();
  closePops();
  closeBig();
  hideTip();
  state.dropdown.hidden = true;
  renderDropdown();
  if (archiveOpen()) closeArchive();
  if (historyOpen()) closeHistory();
  if (highlightsOpen()) closeHighlights();
  const [tree, notes, view] = await Promise.all([chrome.bookmarks.getTree(), getBookmarkNotes().catch(() => ({})), getView().catch(() => ({}))]);
  if (state.done) return;
  state.bookmarkNotes = notes;
  document.querySelectorAll('.bookmarks-view').forEach((element) => element.remove());
  const { back, panel } = viewDialog('bookmarks-view', 'bookmarks-overlay', 'bookmarks-view-heading', closeBookmarks);
  const head = makeElement('div', 'archive-head', null, 'bookmarks-header');
  const title = makeElement('h2', 'archive-title', translate('bookmarksViewTitle'), 'bookmarks-title');
  title.id = 'bookmarks-view-heading';
  const count = makeElement('span', 'count-badge', '', 'bookmarks-count');
  title.append(count);
  const x = makeElement('button', 'archive-close', null, 'bookmarks-close');
  x.type = 'button';
  x.append(svgOf(ICON.close));
  x.title = translate('bookmarksViewClose') + ' (Esc)';
  x.setAttribute('aria-label', translate('bookmarksViewClose'));
  x.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) closeBookmarks(); });
  head.append(title, dialogSubtitle(translate('bookmarksViewSubtitle'), 'bookmarks-subtitle'), x);
  // the bar: the search box, Add bookmark, New folder, Duplicates, the stars; with rows ticked, how many
  // and what can be done to them
  const tools = makeElement('div', 'bookmarks-view-tools', null, 'bookmarks-tools');
  const find = searchField('bookmarks-search', translate('bookmarksViewSearch'), translate('bookmarksViewSearchAria'));
  find.input.setAttribute('role', 'combobox');
  find.input.setAttribute('aria-controls', 'bookmarks-view-tree');
  find.input.setAttribute('aria-expanded', 'true');
  let findTimer = null;
  find.input.addEventListener('input', () => { clearTimeout(findTimer); findTimer = setTimeout(() => { findTimer = null; bookmarksViewFind(find.input.value); }, 100); });
  // The search the box still waits to run, at once (Enter right after typing opens what it finds).
  const flushFind = () => { if (findTimer) { clearTimeout(findTimer); findTimer = null; bookmarksViewFind(find.input.value); } };
  const tool = (testid, icon, label, action, className = 'action') => {
    const buttonElement = makeElement('button', className, null, testid);
    buttonElement.type = 'button';
    buttonElement.append(svgOf(ICON[icon]), makeElement('span', '', label, testid + '-label'));
    buttonElement.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) Promise.resolve(action(buttonElement)).catch((error) => toast(translate('bookmarksViewError'), error)); });
    return buttonElement;
  };
  const add = tool('bookmarks-add', 'plus', translate('bookmarksViewAdd'), () => bookmarksViewEdit(null, { parentId: bookmarksViewHere() }));
  const folder = tool('bookmarks-new-folder', 'folder', translate('bookmarksViewNewFolder'), () => bookmarksViewEdit(null, { parentId: bookmarksViewHere(), folder: true }));
  const duplicatesButton = tool('bookmarks-duplicates', 'duplicate', '', () => bookmarksViewFilter('duplicates'), 'chip');
  const stars = tool('bookmarks-stars', 'star', '', () => bookmarksViewImportStars());
  const selectionBar = makeElement('div', 'bookmarks-view-selected', null, 'bookmarks-selection');
  const selectedCount = makeElement('span', '', '', 'bookmarks-selected');
  const pickedNodes = () => [...state.bookmarksView.picked].map((id) => state.bookmarksView.byId.get(id)).filter(Boolean);
  selectionBar.append(selectedCount,
    button('bookmarks-open-selected', translate('historyOpenSelect'), 'small', () => bookmarksViewOpenAll(pickedNodes().flatMap(bookmarksViewMarksIn)).catch((error) => toast(translate('actionFailed'), error))),
    button('bookmarks-move-selected', translate('bookmarksViewMoveSelect'), 'small', () => bookmarksViewMoveDialog(pickedNodes()).catch((error) => toast(translate('bookmarksViewError'), error))),
    button('bookmarks-copy-selected', translate('actionCopy'), 'small', () => copyLinks(pickedNodes().flatMap(bookmarksViewMarksIn).map((mark) => ({ title: mark.title, url: mark.url })), 'plain').catch((error) => toast(translate('copyFailed'), error))),
    button('bookmarks-delete-selected', translate('bookmarksViewDeleteSelect'), 'small danger', () => bookmarksViewDelete(pickedNodes()).catch((error) => toast(translate('bookmarksViewError'), error))),
    button('bookmarks-clear-selected', translate('bookmarksViewClearSelect'), 'small quiet', () => { state.bookmarksView.picked.clear(); drawBookmarks(); }));
  tools.append(find.box, add, folder, duplicatesButton, stars, selectionBar);
  const body = makeElement('div', 'archive-body', null, 'bookmarks-body');
  const treeElement = makeElement('div', 'bookmarks-view-tree', null, 'bookmarks-tree');
  treeElement.id = 'bookmarks-view-tree';
  treeElement.setAttribute('role', 'tree');
  treeElement.setAttribute('aria-labelledby', 'bookmarks-view-heading');
  treeElement.setAttribute('aria-multiselectable', 'true');
  const empty = makeElement('p', 'empty', '', 'bookmarks-empty');
  body.append(empty, treeElement);
  panel.append(head, tools, body);
  elements.app.append(back);
  const bookmarksView = state.bookmarksView = {
    back, body, tree: treeElement, empty, count, find: find.input, flushFind, selected: selectionBar, selectedCount, x, query: '', current: 0, currentId: null, rows: [], open: new Set(), picked: new Set(), anchorId: null,
    previews: {}, byId: new Map(), tops: [], filter: null, duplicates: new Map(), duplicatesButton, starsButton: stars,
  };
  bookmarksViewIndex(bookmarksView, tree);
  // What was open and the selected row come back (the folders that are still there); the first time, Chrome's own
  // folders are open. The search box starts empty.
  const kept = (view.bookmarksViewOpen || []).filter((id) => bookmarksView.byId.has(id));
  (kept.length ? kept : bookmarksView.tops).forEach((id) => bookmarksView.open.add(id));
  if (view.bookmarksViewSelected && bookmarksView.byId.has(view.bookmarksViewSelected)) bookmarksView.currentId = view.bookmarksViewSelected;
  pruneBookmarkNotes(bookmarksView).catch(() => {});
  drawBookmarks();
  updateInert();
  find.input.focus({ preventScroll: true });
  find.input.select();
  bookmarksViewSelect(bookmarksView.current);
}
// The tree, by id: { id, parentId, title, url, kids (ids, in order), top (Chrome's own folders: fixed), dateAdded, archive }.
function bookmarksViewIndex(bookmarksView, tree) {
  bookmarksView.byId = new Map();
  bookmarksView.tops = [];
  const rootId = tree[0] && tree[0].id; // ('0' in Chrome, 'root________' in Firefox)
  const walk = (rawNode) => {
    const top = rawNode.parentId === rootId;
    const node = { id: rawNode.id, parentId: rawNode.parentId, title: rawNode.title || '', url: rawNode.url || '', dateAdded: rawNode.dateAdded || 0, top, type: top ? folderTypeOf(rawNode) : null, fixed: top || !!rawNode.unmodifiable, kids: [] };
    bookmarksView.byId.set(rawNode.id, node);
    for (const child of rawNode.children || []) { node.kids.push(child.id); walk(child); }
  };
  for (const top of (tree[0] && tree[0].children) || []) { bookmarksView.tops.push(top.id); walk(top); }
  const other = bookmarksView.tops.map((id) => bookmarksView.byId.get(id)).find((node) => node.type === 'other');
  for (const id of (other && other.kids) || []) { const node = bookmarksView.byId.get(id); if (node && !node.url && node.title === ARCHIVE_FOLDER) node.archive = true; }
  // the same address bookmarked more than once (Duplicates), by its normalized address
  const by = new Map();
  for (const node of bookmarksView.byId.values()) if (node.url) { const key = normalizeUrl(node.url) || node.url; by.set(key, (by.get(key) || 0) + 1); }
  bookmarksView.duplicates = new Map([...by].filter(([, count]) => count > 1));
}
const bookmarksViewDuplicateCount = (node) => (node.url ? state.bookmarksView.duplicates.get(normalizeUrl(node.url) || node.url) || 0 : 0);
const bookmarksViewPath = (node) => { const out = []; for (let parent = state.bookmarksView.byId.get(node.parentId); parent; parent = state.bookmarksView.byId.get(parent.parentId)) out.unshift(parent.title || translate('untitled')); return out.join(' › '); };
const bookmarksViewMarksIn = (node) => (!node ? [] : node.url ? [node] : node.kids.flatMap((childId) => bookmarksViewMarksIn(state.bookmarksView.byId.get(childId))));
// Notes on bookmarks that are no longer there (deleted in Chrome's own manager) go.
async function pruneBookmarkNotes(bookmarksView) {
  const gone = Object.keys(state.bookmarkNotes || {}).filter((id) => !bookmarksView.byId.has(id));
  if (gone.length) state.bookmarkNotes = await putBookmarkNotes(Object.fromEntries(gone.map((id) => [id, null])));
}
// After a change: the tree read again; what was open, picked and selected stays so (if it still is there).
async function reloadBookmarks() {
  const bookmarksView = state.bookmarksView;
  state.marks = null; // the search reads them again
  if (!bookmarksView) return;
  const tree = await chrome.bookmarks.getTree();
  if (state.bookmarksView !== bookmarksView) return;
  bookmarksViewIndex(bookmarksView, tree);
  for (const id of [...bookmarksView.picked]) if (!bookmarksView.byId.has(id)) bookmarksView.picked.delete(id);
  drawBookmarks();
}
// A bookmark as an entry (what the menu, the big preview, a star and a snooze read), kept with its node.
function bookmarkEntry(node) {
  const bookmarksView = state.bookmarksView;
  const preview = (bookmarksView && bookmarksView.previews[normalizeUrl(node.url)]) || null;
  if (!node.entry) node.entry = { kind: 'bmk', key: 'b' + node.id, url: node.url, node, item: { url: node.url, title: node.title, timestamp: node.dateAdded, session: null, fields: [[node.title, node.url]] } };
  node.entry.preview = preview;
  node.entry.info = [node.url, bookmarksViewPath(node), node.dateAdded ? translate('bookmarksViewAdded', { time: fullTime(node.dateAdded) }) : ''].filter(Boolean);
  return node.entry;
}
// The rows shown, in order: each folder's contents while it is open; searching or filtering, the matches and the
// folders they are in.
function bookmarksViewRows() {
  const bookmarksView = state.bookmarksView, query = bookmarksView.query.trim();
  const rows = [];
  if (!query && !bookmarksView.filter) {
    const walk = (id, depth) => { const node = bookmarksView.byId.get(id); rows.push({ n: node, depth }); if (!node.url && bookmarksView.open.has(id)) node.kids.forEach((childId) => walk(childId, depth + 1)); };
    bookmarksView.tops.forEach((id) => walk(id, 0));
    return rows;
  }
  const matchedIds = new Set();
  for (const node of bookmarksView.byId.values()) {
    if (node.top) continue;
    if (bookmarksView.filter === 'duplicates' && !bookmarksViewDuplicateCount(node)) continue;
    if (bookmarksView.filter && !node.url) continue;
    const found = !query || (node.url ? matches(query, node.title, hostOf(node.url), node.url, bookmarkNoteOf(node.id), statusField(statusText('bookmarked', isStarred(node.url) && 'starred', bookmarkNoteOf(node.id) && 'note'))) : matches(query, node.title));
    if (!found) continue;
    matchedIds.add(node.id);
    for (let parent = bookmarksView.byId.get(node.parentId); parent; parent = bookmarksView.byId.get(parent.parentId)) matchedIds.add(parent.id);
  }
  const walk = (id, depth) => { if (!matchedIds.has(id)) return; const node = bookmarksView.byId.get(id); rows.push({ n: node, depth }); if (!node.url) node.kids.forEach((childId) => walk(childId, depth + 1)); };
  bookmarksView.tops.forEach((id) => walk(id, 0));
  return rows;
}
// The search box's text (it waits for a pause in typing): its first bookmark found is selected.
function bookmarksViewFind(text) {
  const bookmarksView = state.bookmarksView;
  if (!bookmarksView) return;
  bookmarksView.query = text;
  bookmarksView.currentId = null;
  bookmarksView.current = 0;
  drawBookmarks();
  const first = bookmarksView.rows.findIndex((row) => row.n.url);
  if ((bookmarksView.query.trim() || bookmarksView.filter) && first >= 0) bookmarksViewSelect(first);
}
function bookmarksViewFilter(kind) {
  const bookmarksView = state.bookmarksView;
  bookmarksView.filter = bookmarksView.filter === kind ? null : kind;
  bookmarksViewFind(bookmarksView.find.value);
}
function drawBookmarks() {
  const bookmarksView = state.bookmarksView;
  if (!bookmarksView) return;
  bookmarksView.rows = bookmarksViewRows();
  const at = bookmarksView.currentId ? bookmarksView.rows.findIndex((row) => row.n.id === bookmarksView.currentId) : -1;
  bookmarksView.current = at >= 0 ? at : Math.max(0, Math.min(bookmarksView.current, bookmarksView.rows.length - 1));
  if (bookmarksViewObserver) bookmarksViewObserver.disconnect();
  bookmarksViewObserver = new IntersectionObserver((seen) => { const ids = seen.filter((entry) => entry.isIntersecting).map((entry) => entry.target.dataset.bookmark); if (ids.length) loadBookmarksViewPreviews(ids); }, { root: bookmarksView.body, rootMargin: '400px 0px' });
  bookmarksView.tree.replaceChildren(...bookmarksView.rows.map(bookmarksViewRow));
  const marks = [...bookmarksView.byId.values()].filter((node) => node.url).length;
  bookmarksView.count.textContent = String(marks);
  const searching = !!bookmarksView.query.trim() || !!bookmarksView.filter;
  const shown = searching ? bookmarksView.rows.some((row) => row.n.url || !row.n.top) : marks > 0 || bookmarksView.rows.length > bookmarksView.tops.length;
  bookmarksView.empty.textContent = translate(searching ? 'bookmarksViewNoMatch' : 'bookmarksViewEmpty');
  bookmarksView.empty.hidden = shown;
  bookmarksView.selected.hidden = !bookmarksView.picked.size;
  bookmarksView.selectedCount.textContent = translate('bookmarksViewSelected', { count: bookmarksView.picked.size });
  bookmarksView.back.classList.toggle('picking', bookmarksView.picked.size > 0);
  const duplicateCount = [...bookmarksView.byId.values()].filter((node) => bookmarksViewDuplicateCount(node)).length;
  bookmarksView.duplicatesButton.hidden = !duplicateCount && bookmarksView.filter !== 'duplicates';
  bookmarksView.duplicatesButton.setAttribute('aria-pressed', String(bookmarksView.filter === 'duplicates'));
  bookmarksView.duplicatesButton.lastChild.textContent = translate('bookmarksViewDuplicates', { count: duplicateCount });
  const starsLeft = bookmarksViewStarsToImport();
  bookmarksView.starsButton.hidden = !starsLeft.length;
  bookmarksView.starsButton.lastChild.textContent = translate('bookmarksViewImportStars', { count: starsLeft.length });
  bookmarksView.starsButton.title = translate('bookmarksViewStarsTip');
  bookmarksViewSelect(bookmarksView.current, false);
  // the previews of the first rows at once; the others as they scroll into view
  loadBookmarksViewPreviews(bookmarksView.rows.slice(0, BOOKMARKS_VIEW_EAGER).filter((row) => row.n.url).map((row) => row.n.id));
}
// Read the previews of these bookmarks (the ones not read yet) and put them in their rows.
async function loadBookmarksViewPreviews(ids) {
  const bookmarksView = state.bookmarksView;
  if (!bookmarksView) return;
  bookmarksView.asked = bookmarksView.asked || new Set();
  const want = ids.map((id) => bookmarksView.byId.get(id)).filter((node) => node && node.url && !bookmarksView.asked.has(node.id));
  if (!want.length) return;
  want.forEach((node) => bookmarksView.asked.add(node.id));
  const previews = await readPreviews(want.map((node) => node.url)).catch(() => ({}));
  if (state.bookmarksView !== bookmarksView) return;
  Object.assign(bookmarksView.previews, previews);
  for (const node of want) {
    const preview = previews[normalizeUrl(node.url)];
    const row = document.getElementById('bookmarks-view-' + node.id);
    if (!preview || !preview.img || !row) continue;
    const image = row.querySelector('[data-testid="bookmarks-view-favicon"]');
    if (!image) continue;
    image.className = 'shot';
    image.dataset.testid = 'bookmarks-view-preview';
    image.src = preview.img;
  }
}
function bookmarksViewRow({ n: node, depth }, i) {
  const bookmarksView = state.bookmarksView;
  const query = bookmarksView.query.trim();
  const searching = !!query || !!bookmarksView.filter;
  const open = !node.url && (searching || bookmarksView.open.has(node.id));
  const picked = bookmarksView.picked.has(node.id);
  const row = makeElement('div', 'bookmarks-view-row ' + (node.url ? 'mark' : 'folder') + (!node.url && !open ? ' shut' : '') + (picked ? ' picked' : '') + (node.archive ? ' archive' : ''), null, node.url ? 'bookmarks-view-mark' : 'bookmarks-view-folder');
  row.id = 'bookmarks-view-' + node.id;
  row.dataset.bookmark = node.id;
  row.setAttribute('role', 'treeitem');
  row.setAttribute('aria-level', String(depth + 1));
  row.setAttribute('aria-selected', 'false');
  if (!node.fixed) row.setAttribute('aria-checked', String(picked));
  row.style.setProperty('--depth', depth);
  const title = node.title || (node.url ? hostOf(node.url) : '') || translate('untitled');
  const titleElement = makeElement('span', 'bookmarks-view-title', null, 'bookmarks-view-title');
  titleElement.append(query ? highlight(title, query) : title);
  const actionsRow = makeElement('div', 'bookmarks-view-actions', null, 'bookmarks-view-actions');
  const rowAction = (testid, icon, label, action, className = '') => {
    const buttonElement = makeElement('button', 'quick-button' + className, null, testid);
    buttonElement.type = 'button';
    buttonElement.title = label;
    buttonElement.setAttribute('aria-label', label);
    buttonElement.append(svgOf(ICON[icon]));
    buttonElement.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) { bookmarksView.currentId = node.id; bookmarksViewSelect(i, false); Promise.resolve(action(buttonElement)).catch((error) => toast(translate('bookmarksViewError'), error)); } });
    return buttonElement;
  };
  const more = rowAction('quick-more', 'more', translate('cardMenu'), (anchorButton) => bookmarksViewMenu(node, { anchor: anchorButton }));
  more.setAttribute('aria-haspopup', 'menu');
  let pick = null;
  if (!node.fixed) {
    pick = makeElement('button', 'bookmarks-view-pick' + (picked ? ' on' : ''), null, 'bookmarks-view-pick');
    pick.type = 'button';
    pick.setAttribute('role', 'checkbox');
    pick.setAttribute('aria-checked', String(picked));
    pick.setAttribute('aria-label', translate('bookmarksViewSelect'));
    pick.append(svgOf(ICON.check));
    pick.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) bookmarksViewPick(node.id, { range: event.shiftKey }); });
  }
  if (!node.url) {
    row.setAttribute('aria-expanded', String(open));
    const chevron = makeElement('span', 'bookmarks-view-chevron', null, 'bookmarks-view-chevron');
    chevron.append(svgOf(ICON.chevron));
    const folderIcon = makeElement('span', 'bookmarks-view-folder', null, 'bookmarks-view-folder-icon');
    folderIcon.append(svgOf(ICON[node.archive ? 'archive' : 'folder']));
    row.append(...[chevron, pick, folderIcon].filter(Boolean), titleElement, makeElement('span', 'tag', translate('bookmarksViewItems', { count: node.kids.length }), 'bookmarks-view-count'));
    if (node.archive) row.append(makeElement('span', 'tag snooze', translate('bookmarksViewArchiveTag'), 'bookmarks-view-archive-tag'));
    actionsRow.append(rowAction('bookmarks-view-add-here', 'plus', translate('bookmarksViewAddHere'), () => bookmarksViewEdit(null, { parentId: node.id })));
    if (!node.fixed) actionsRow.append(rowAction('bookmarks-view-rename', 'brush', translate('bookmarksViewRename'), () => bookmarksViewEdit(node)), rowAction('bookmarks-view-delete', 'trash', translate('bookmarksViewDeleteFolder'), () => bookmarksViewDelete([node]), ' delete'));
    actionsRow.append(more);
    row.append(actionsRow);
    row.title = node.archive ? title + '\n' + translate('bookmarksViewArchiveTip') : title;
  } else {
    const entry = bookmarkEntry(node);
    const picture = makeElement('div', 'bookmarks-view-picture', null, 'bookmarks-view-picture');
    const image = makeElement('img', entry.preview && entry.preview.img ? 'shot' : 'favicon', null, entry.preview && entry.preview.img ? 'bookmarks-view-preview' : 'bookmarks-view-favicon');
    image.src = entry.preview && entry.preview.img ? entry.preview.img : favicon(node.url);
    image.alt = '';
    picture.append(image);
    const text = makeElement('div', 'bookmarks-view-text', null, 'bookmarks-view-text');
    const titleRow = makeElement('span', 'bookmarks-view-title-line', null, 'bookmarks-view-title-row');
    titleRow.append(titleElement);
    const duplicateCount = bookmarksViewDuplicateCount(node);
    if (duplicateCount) titleRow.append(makeElement('span', 'tag', translate('bookmarksViewDuplicateTag', { count: duplicateCount }), 'bookmarks-view-duplicate'));
    const subtitle = makeElement('span', 'bookmarks-view-subtitle', null, 'bookmarks-view-address');
    const site = siteOf(node.url) || node.url;
    subtitle.append(query ? highlight(site, query) : site);
    if (searching) subtitle.append(makeElement('span', 'bookmarks-view-path', ' · ' + bookmarksViewPath(node), 'bookmarks-view-path')); // where it is, the tree being cut down to the matches
    const note = bookmarkNoteOf(node.id);
    const noteLine = makeElement('span', 'bookmarks-view-note', null, 'bookmarks-view-note-text');
    noteLine.append(query && note ? highlight(note, query) : note);
    noteLine.hidden = !note;
    text.append(titleRow, subtitle, noteLine);
    const noteButtonElement = rowAction('quick-note', 'note', translate('noteAdd'), (anchorButton) => bookmarksViewNote(node, anchorButton), ' note');
    paintNote(noteButtonElement, note);
    noteButtonElement.addEventListener('mouseenter', () => noteTip(noteButtonElement));
    noteButtonElement.addEventListener('mouseleave', hideTipSoon);
    actionsRow.append(noteButtonElement, rowAction('quick-big', 'expand', translate('historyBig'), () => openBig(bookmarkEntry(node))), rowAction('bookmarks-view-edit', 'brush', translate('bookmarksViewEdit'), () => bookmarksViewEdit(node)),
      rowAction('bookmarks-view-delete', 'trash', translate('bookmarksViewDelete'), () => bookmarksViewDelete([node]), ' delete'), more);
    row.append(pick, picture, text, actionsRow);
    row.title = translate('bookmarksViewOpenTip', { title }) + '\n' + entry.info.join('\n');
    if (i >= BOOKMARKS_VIEW_EAGER && bookmarksViewObserver) bookmarksViewObserver.observe(row);
  }
  mouseOnly(row);
  row.addEventListener('click', (event) => {
    event.stopPropagation();
    if (!pointerAllowed()) return;
    bookmarksView.currentId = node.id;
    if ((event.ctrlKey || event.metaKey) && !node.fixed) return bookmarksViewPick(node.id);
    if (event.shiftKey && bookmarksView.picked.size && !node.fixed) return bookmarksViewPick(node.id, { range: true });
    if (!node.url) return bookmarksViewToggle(node.id);
    if (event.shiftKey) { bookmarksViewSelect(i, false); return openBig(bookmarkEntry(node)); }
    openPage(node.url);
  });
  onMiddleClick(row, () => { if (node.url) historyBehind(bookmarkEntry(node).item).catch((error) => toast(translate('actionFailed'), error)); });
  row.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (!pointerAllowed()) return;
    bookmarksView.currentId = node.id;
    bookmarksViewSelect(i, false);
    bookmarksViewMenu(node, { at: { x: event.clientX, y: event.clientY } });
  });
  if (!node.fixed) bookmarksViewDrag(row, node);
  else if (!node.url) bookmarksViewDrop(row, node);
  return row;
}
// Drag rows to move them: onto a folder (its middle) puts them in it, above or below a row puts them beside it. The
// ticked rows go together when the one dragged is ticked. Undo puts them back.
function bookmarksViewDrag(row, node) {
  row.draggable = true;
  row.addEventListener('dragstart', (event) => {
    const bookmarksView = state.bookmarksView;
    bookmarksView.drag = bookmarksView.picked.has(node.id) ? [...bookmarksView.picked] : [node.id];
    event.dataTransfer.effectAllowed = 'move';
    try { event.dataTransfer.setData('text/plain', node.url || node.title); } catch {}
    row.classList.add('dragging');
  });
  row.addEventListener('dragend', () => { row.classList.remove('dragging'); document.querySelectorAll('.bookmarks-view-row.drop-before, .bookmarks-view-row.drop-after, .bookmarks-view-row.drop-into').forEach((otherRow) => otherRow.classList.remove('drop-before', 'drop-after', 'drop-into')); if (state.bookmarksView) state.bookmarksView.drag = null; });
  bookmarksViewDrop(row, node);
}
function bookmarksViewDrop(row, node) {
  const where = (event) => {
    const bounds = row.getBoundingClientRect(), y = (event.clientY - bounds.top) / (bounds.height || 1);
    if (!node.url && (node.fixed || (y > 0.25 && y < 0.75))) return 'into';
    return y < 0.5 ? 'before' : 'after';
  };
  const allowed = (position) => {
    const bookmarksView = state.bookmarksView;
    if (!bookmarksView || !bookmarksView.drag) return false;
    const target = position === 'into' ? node : bookmarksView.byId.get(node.parentId);
    if (!target) return false;
    // never into itself or into a folder inside it
    for (let parent = target; parent; parent = bookmarksView.byId.get(parent.parentId)) if (bookmarksView.drag.includes(parent.id)) return false;
    return !bookmarksView.drag.includes(node.id);
  };
  row.addEventListener('dragover', (event) => {
    const position = where(event);
    if (!allowed(position)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    row.classList.toggle('drop-into', position === 'into');
    row.classList.toggle('drop-before', position === 'before');
    row.classList.toggle('drop-after', position === 'after');
  });
  row.addEventListener('dragleave', () => row.classList.remove('drop-before', 'drop-after', 'drop-into'));
  row.addEventListener('drop', (event) => {
    const position = where(event);
    row.classList.remove('drop-before', 'drop-after', 'drop-into');
    const bookmarksView = state.bookmarksView;
    if (!allowed(position)) return;
    event.preventDefault();
    const ids = bookmarksView.drag;
    bookmarksView.drag = null;
    const parent = position === 'into' ? node : bookmarksView.byId.get(node.parentId);
    const index = position === 'into' ? parent.kids.length : parent.kids.indexOf(node.id) + (position === 'after' ? 1 : 0);
    if (position === 'into') bookmarksView.open.add(parent.id);
    bookmarksViewMove(ids.map((id) => bookmarksView.byId.get(id)).filter(Boolean), parent.id, index).catch((error) => toast(translate('bookmarksViewError'), error));
  });
}
// Where each node is now (its folder, its place): what Undo of a move puts back.
const bookmarksViewPlace = (node) => { const parent = state.bookmarksView.byId.get(node.parentId); return { id: node.id, parentId: node.parentId, index: parent ? parent.kids.indexOf(node.id) : 0 }; };
// Put places back (in order, so each lands where it was).
async function bookmarksViewUnmove(places) {
  for (const place of [...places].sort((firstPlace, secondPlace) => firstPlace.index - secondPlace.index)) await chrome.bookmarks.move(place.id, { parentId: place.parentId, index: place.index }).catch(() => {});
  await reloadBookmarks();
}
// Move nodes into a folder at `index` (Chrome's meaning: as if put before the node now there), in their order.
async function bookmarksViewMove(nodes, parentId, index = null) {
  const bookmarksView = state.bookmarksView;
  nodes = nodes.filter((node) => node && !node.fixed);
  const ids = new Set(nodes.map((node) => node.id));
  nodes = nodes.filter((node) => { for (let parent = bookmarksView.byId.get(node.parentId); parent; parent = bookmarksView.byId.get(parent.parentId)) if (ids.has(parent.id)) return false; return true; });
  if (!nodes.length) return;
  const places = nodes.map(bookmarksViewPlace);
  let at = index;
  for (const node of nodes) {
    if (at === null) await chrome.bookmarks.move(node.id, { parentId });
    else {
      const previousPlace = bookmarksViewPlace(node);
      await chrome.bookmarks.move(node.id, { parentId, index: at });
      // the next goes after it: one further on, unless this one was before `at` in the same folder (its place freed)
      if (!(previousPlace.parentId === parentId && previousPlace.index < at)) at++;
      await reloadBookmarks();
    }
  }
  bookmarksView.currentId = nodes[0].id;
  for (let parent = bookmarksView.byId.get(parentId); parent; parent = bookmarksView.byId.get(parent.parentId)) bookmarksView.open.add(parent.id);
  await reloadBookmarks();
  bookmarksViewRemember();
  toast(translate('bookmarksViewMoved', { count: nodes.length }), null, { label: translate('undo'), run: () => bookmarksViewUnmove(places) });
}
// "Move to…": the picked rows into the folder chosen in a dialog.
async function bookmarksViewMoveDialog(nodes) {
  const bookmarksView = state.bookmarksView;
  nodes = nodes.filter((node) => node && !node.fixed);
  if (!nodes.length) return;
  const tree = await chrome.bookmarks.getTree();
  const inside = (id) => { for (let parent = bookmarksView.byId.get(id); parent; parent = bookmarksView.byId.get(parent.parentId)) if (nodes.some((node) => node.id === parent.id)) return true; return false; };
  const folders = markFolders(tree).filter((folder) => !inside(folder.id));
  const box = makeElement('form', 'bookmark-form', null, 'bookmarks-view-move-form');
  const heading = makeElement('h3', '', translate('bookmarksViewMoveTitle', { count: nodes.length }), 'dialog-title');
  heading.id = 'dlg-title';
  const folderField = folderSelect(folders, bookmarksView.byId.get(nodes[0].parentId) ? nodes[0].parentId : '', 'bookmarks-view-move-folder');
  const row = makeElement('div', 'row', null, 'bookmarks-view-move-buttons');
  const ok = makeElement('button', 'button primary', translate('bookmarksViewMoveSelect'), 'bookmarks-view-move-save');
  ok.type = 'submit';
  row.append(makeElement('span', 'grow', null, 'bookmarks-view-move-spacer'), button('bookmarks-view-move-cancel', translate('cancel'), 'quiet', closeDialog), ok);
  box.append(heading, folderField.label, folderField.select, row);
  box.addEventListener('submit', (event) => { event.preventDefault(); if (!pointerAllowed()) return; closeDialog(); bookmarksView.picked.clear(); bookmarksViewMove(nodes, folderField.select.value).catch((error) => toast(translate('bookmarksViewError'), error)); });
  showDialog('bookmark-edit', [box]);
  fancySelect(folderField.select);
  ok.focus({ preventScroll: true });
}
// A select of folders (their paths): { label, select }.
function folderSelect(folders, value, testid) {
  const label = makeElement('label', 'bookmark-label', translate('bookmarksViewFolder'), testid + '-label');
  const select = makeElement('select', '', null, testid);
  select.id = 'f-' + testid;
  label.htmlFor = select.id;
  select.setAttribute('aria-label', translate('bookmarksViewFolder'));
  for (const folder of folders) { const option = makeElement('option', '', folder.path, testid + '-option'); option.value = folder.id; select.append(option); }
  select.value = folders.some((folder) => folder.id === value) ? value : (folders.find((folder) => folder.other) || folders[0] || {}).id || '';
  return { label, select };
}
function bookmarksViewSelect(i, scroll = true) {
  const bookmarksView = state.bookmarksView;
  if (!bookmarksView) return;
  const rows = [...bookmarksView.tree.children];
  if (!rows.length) { bookmarksView.find.removeAttribute('aria-activedescendant'); return; }
  bookmarksView.current = Math.max(0, Math.min(rows.length - 1, i));
  bookmarksView.currentId = bookmarksView.rows[bookmarksView.current].n.id;
  rows.forEach((row, index) => row.setAttribute('aria-selected', String(index === bookmarksView.current)));
  bookmarksView.tree.setAttribute('aria-activedescendant', rows[bookmarksView.current].id);
  bookmarksView.find.setAttribute('aria-activedescendant', rows[bookmarksView.current].id);
  if (scroll) rows[bookmarksView.current].scrollIntoView({ block: 'nearest' });
  clearTimeout(bookmarksView.saveTimer);
  bookmarksView.saveTimer = setTimeout(() => { if (state.bookmarksView === bookmarksView && bookmarksView.back.isConnected) bookmarksViewRemember(); }, 400);
}
// What comes back next time: the open folders and the selected row.
function bookmarksViewRemember() {
  const bookmarksView = state.bookmarksView;
  if (!bookmarksView) return;
  updateView({ bookmarksViewOpen: [...bookmarksView.open].slice(-500), bookmarksViewSelected: bookmarksView.currentId || '' }).catch(() => {});
}
function bookmarksViewToggle(id, open = null) {
  const bookmarksView = state.bookmarksView;
  if (bookmarksView.query.trim() || bookmarksView.filter) return; // searching, every folder with a match is open
  const on = open === null ? !bookmarksView.open.has(id) : open;
  if (on) bookmarksView.open.add(id); else bookmarksView.open.delete(id);
  bookmarksView.currentId = id;
  drawBookmarks();
  bookmarksViewRemember();
}
// "*": every folder beside the selected row opens (the ARIA tree's own key).
function bookmarksViewOpenSiblings() {
  const bookmarksView = state.bookmarksView;
  const row = bookmarksView.rows[bookmarksView.current];
  if (!row || bookmarksView.query.trim() || bookmarksView.filter) return;
  const parent = bookmarksView.byId.get(row.n.parentId);
  const siblings = parent ? parent.kids : bookmarksView.tops;
  siblings.forEach((id) => { const sibling = bookmarksView.byId.get(id); if (sibling && !sibling.url) bookmarksView.open.add(id); });
  drawBookmarks();
  bookmarksViewRemember();
}
// Tick a row, or (`range`) every row from the last one ticked to it; the number is said out loud.
function bookmarksViewPick(id, { range = false } = {}) {
  const bookmarksView = state.bookmarksView;
  const node = bookmarksView.byId.get(id);
  if (!node || node.fixed) return;
  const i = bookmarksView.rows.findIndex((row) => row.n.id === id);
  const anchorIndex = bookmarksView.anchorId ? bookmarksView.rows.findIndex((row) => row.n.id === bookmarksView.anchorId) : -1;
  if (range && anchorIndex >= 0 && i >= 0) {
    const [start, end] = anchorIndex < i ? [anchorIndex, i] : [i, anchorIndex];
    for (let index = start; index <= end; index++) if (!bookmarksView.rows[index].n.fixed) bookmarksView.picked.add(bookmarksView.rows[index].n.id);
  } else if (bookmarksView.picked.has(id)) bookmarksView.picked.delete(id);
  else bookmarksView.picked.add(id);
  bookmarksView.anchorId = id;
  bookmarksView.currentId = id;
  drawBookmarks();
  elements.live.textContent = translate('bookmarksViewSelected', { count: bookmarksView.picked.size });
}
// The folder a new bookmark or folder goes into: the selected folder, or the selected bookmark's; else Other bookmarks.
function bookmarksViewHere() {
  const bookmarksView = state.bookmarksView;
  const row = bookmarksView.rows[bookmarksView.current];
  if (row) return row.n.url ? row.n.parentId : row.n.id;
  return (bookmarksView.tops.map((id) => bookmarksView.byId.get(id)).find((node) => /other/i.test(node.title)) || {}).id || bookmarksView.tops[1] || bookmarksView.tops[0];
}
function closeBookmarks() {
  closePops();
  if (state.bookmarksView) { clearTimeout(state.bookmarksView.saveTimer); state.bookmarksView.find.value = ''; state.bookmarksView.query = ''; }
  bookmarksViewRemember();
  if (bookmarksViewObserver) { bookmarksViewObserver.disconnect(); bookmarksViewObserver = null; }
  document.querySelectorAll('.bookmarks-view').forEach((element) => element.remove());
  state.bookmarksView = null;
  updateInert();
  viewBack(byId('bookmarks-button')).focus({ preventScroll: true });
}
// A bookmark's note: the note card, writing to the bookmark's own notes (not the page's).
function bookmarksViewNote(node, anchor) {
  notePopover(node.url, anchor, {
    label: translate('bookmarksViewNoteTitle'), hint: translate('bookmarksViewNoteHint'), get: () => bookmarkNoteOf(node.id),
    set: async (text) => {
      state.bookmarkNotes = await setBookmarkNote(node.id, text, node.url);
      const row = document.getElementById('bookmarks-view-' + node.id);
      const line = row && row.querySelector('[data-testid="bookmarks-view-note-text"]');
      if (line) { line.textContent = bookmarkNoteOf(node.id); line.hidden = !line.textContent; }
    },
  });
}
// What it takes to put deleted bookmarks back (Undo): each with its place, its note, and a folder's contents.
function bookmarksViewSnapshot(node) {
  const bookmarksView = state.bookmarksView;
  const parent = bookmarksView.byId.get(node.parentId);
  const snap = (entryNode, index) => ({ title: entryNode.title, url: entryNode.url, parentId: entryNode.parentId, index, note: entryNode.url ? bookmarkNoteOf(entryNode.id) : '', kids: entryNode.url ? null : entryNode.kids.map((childId, i) => snap(bookmarksView.byId.get(childId), i)) });
  return snap(node, parent ? parent.kids.indexOf(node.id) : 0);
}
// Delete bookmarks and folders (a folder with all it holds). Ten bookmarks or more ask first. Undo makes them again,
// where they were, notes and all.
async function bookmarksViewDelete(nodes, { asked = false } = {}) {
  const bookmarksView = state.bookmarksView;
  if (!bookmarksView) return;
  nodes = nodes.filter((node) => node && !node.fixed);
  const ids = new Set(nodes.map((node) => node.id));
  nodes = nodes.filter((node) => { for (let parent = bookmarksView.byId.get(node.parentId); parent; parent = bookmarksView.byId.get(parent.parentId)) if (ids.has(parent.id)) return false; return true; }); // (inside a folder that goes too)
  if (!nodes.length) return;
  const marks = nodes.flatMap(bookmarksViewMarksIn);
  const isSingleFolder = nodes.length === 1 && !nodes[0].url;
  if (!asked && marks.length >= BOOKMARKS_VIEW_CONFIRM_DELETE) {
    return confirmDialog({
      title: isSingleFolder ? translate('bookmarksViewDeleteFolderAsk', { name: nodes[0].title || translate('untitled') }) : translate('bookmarksViewDeleteAsk', { count: marks.length }),
      text: translate('bookmarksViewDeleteAskText', { count: marks.length }), testid: 'bookmarks-view-delete-ask',
      actions: [{ label: translate('bookmarksViewDelete'), className: 'danger', testid: 'bookmarks-view-delete-ask-ok', error: translate('bookmarksViewError'), run: () => bookmarksViewDelete(nodes, { asked: true }) }],
    });
  }
  const snaps = nodes.map(bookmarksViewSnapshot);
  const row = bookmarksView.rows.findIndex((row) => ids.has(row.n.id));
  for (const node of nodes) await (node.url ? chrome.bookmarks.remove(node.id) : chrome.bookmarks.removeTree(node.id));
  if (marks.some((mark) => bookmarkNoteOf(mark.id))) state.bookmarkNotes = await putBookmarkNotes(Object.fromEntries(marks.map((mark) => [mark.id, { n: '', u: mark.url }])));
  nodes.forEach((node) => bookmarksView.picked.delete(node.id));
  marks.forEach((mark) => bookmarksView.picked.delete(mark.id));
  bookmarksView.currentId = null;
  bookmarksView.current = Math.max(0, row);
  await reloadBookmarks();
  toast(isSingleFolder ? translate('bookmarksViewFolderDeleted', { name: nodes[0].title || translate('untitled') }) : translate('bookmarksViewDeleted', { count: marks.length }), null, { label: translate('undo'), run: async () => { await bookmarksViewRestore(snaps); await reloadBookmarks(); } });
}
async function bookmarksViewRestore(snaps) {
  const notes = {};
  const make = async (snapshot, parentId, index) => {
    const made = await chrome.bookmarks.create({ parentId, index, title: snapshot.title, ...(snapshot.url ? { url: snapshot.url } : {}) });
    if (snapshot.url && snapshot.note) notes[made.id] = { n: snapshot.note, u: snapshot.url };
    for (const [i, childSnapshot] of (snapshot.kids || []).entries()) await make(childSnapshot, made.id, i);
  };
  for (const snapshot of [...snaps].sort((firstSnapshot, secondSnapshot) => firstSnapshot.index - secondSnapshot.index)) await make(snapshot, snapshot.parentId, snapshot.index);
  if (Object.keys(notes).length) state.bookmarkNotes = await putBookmarkNotes(notes);
}
// An address as typed ("example.com"): with https:// when it has no scheme; '' when it isn't one.
function webAddress(text) {
  let url = String(text || '').trim();
  if (!url) return '';
  if (!/^[a-z][\w+.-]*:/i.test(url)) url = 'https://' + url;
  try { return new URL(url).href; } catch { return ''; }
}
// Edit a bookmark (name, address, folder, note) or a folder (name, where it is); with no node, add one into
// `parentId` (a new bookmark starts as the page Windowful tabs was opened over, and says where that page is bookmarked
// already). The note at the bottom has Undo.
async function bookmarksViewEdit(node = null, { parentId = null, folder = false } = {}) {
  const bookmarksView = state.bookmarksView;
  if (!bookmarksView || (node && node.fixed)) return;
  const isFolder = node ? !node.url : folder;
  const tree = await chrome.bookmarks.getTree();
  if (state.done || state.bookmarksView !== bookmarksView) return;
  const inside = (id) => { for (let parent = bookmarksView.byId.get(id); parent; parent = bookmarksView.byId.get(parent.parentId)) if (node && parent.id === node.id) return true; return false; };
  const folders = markFolders(tree).filter((folder) => !(node && !node.url && inside(folder.id)));
  const form = makeElement('form', 'bookmark-form', null, 'bookmarks-view-edit-form');
  const heading = makeElement('h3', '', translate(node ? (isFolder ? 'bookmarksViewRenameTitle' : 'bookmarksViewEditTitle') : (isFolder ? 'bookmarksViewFolderTitle' : 'bookmarksViewAddTitle')), 'dialog-title');
  heading.id = 'dlg-title';
  form.append(heading);
  const field = (testid, label, value, tag = 'input') => {
    const labelElement = makeElement('label', 'bookmark-label', label, testid + '-label');
    const input = makeElement(tag, 'bookmark-input', null, testid);
    input.id = 'f-' + testid;
    labelElement.htmlFor = input.id;
    input.value = value;
    input.maxLength = tag === 'textarea' ? LIMITS.NOTE_MAX : 2000;
    input.spellcheck = tag === 'textarea';
    form.append(labelElement, input);
    return input;
  };
  const page = !node && !isFolder ? sourceTab() : null;
  const usable = page && !isOwnUrl(urlOf(page)) && /^(https?|file|ftp):/i.test(urlOf(page));
  const name = field('bookmarks-view-edit-name', translate('bookmarksViewName'), node ? node.title : usable ? page.title || '' : '');
  const url = isFolder ? null : field('bookmarks-view-edit-url', translate('bookmarksViewUrl'), node ? node.url : usable ? urlOf(page) : '');
  if (url) url.type = 'url';
  const have = makeElement('p', 'note', '', 'bookmarks-view-edit-have');
  have.hidden = true;
  if (url) form.append(have);
  const folderField = folderSelect(folders, node ? node.parentId : parentId, 'bookmarks-view-edit-folder');
  form.append(folderField.label, folderField.select);
  const note = isFolder ? null : field('bookmarks-view-edit-note', translate('bookmarksViewNoteTitle'), node ? bookmarkNoteOf(node.id) : '', 'textarea');
  const errorElement = makeElement('p', 'popover-error', '', 'bookmarks-view-edit-error');
  errorElement.hidden = true;
  const row = makeElement('div', 'row', null, 'bookmarks-view-edit-buttons');
  const save = makeElement('button', 'button primary', translate('bookmarksViewSave'), 'bookmarks-view-edit-save');
  save.type = 'submit';
  row.append(makeElement('span', 'grow', null, 'bookmarks-view-edit-spacer'), button('bookmarks-view-edit-cancel', translate('cancel'), 'quiet', closeDialog), save);
  form.append(errorElement, row);
  // "Already bookmarked in …": the address's other bookmarks, as it is typed
  let haveTimer = null;
  const sayHave = async () => {
    const address = webAddress(url.value);
    const found = address ? (await chrome.bookmarks.search({ url: address }).catch(() => [])).filter((bookmark) => !node || bookmark.id !== node.id) : [];
    if (state.bookmarksView !== bookmarksView) return;
    const where = [...new Set(found.map((bookmark) => { const parent = bookmarksView.byId.get(bookmark.parentId); return parent ? [bookmarksViewPath(parent), parent.title].filter(Boolean).join(' › ') : ''; }).filter(Boolean))];
    have.textContent = where.length ? translate('markHave', { folders: where.join(', ') }) : '';
    have.hidden = !where.length;
  };
  if (url) { url.addEventListener('input', () => { clearTimeout(haveTimer); haveTimer = setTimeout(sayHave, 250); }); sayHave(); }
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!pointerAllowed()) return;
    const title = name.value.trim();
    const address = url ? (node && url.value.trim() === node.url ? node.url : webAddress(url.value)) : '';
    if (url && !address) { errorElement.textContent = translate('bookmarksViewBadUrl'); errorElement.hidden = false; url.focus(); return; }
    if (isFolder && !title) { name.focus(); return; }
    save.disabled = true;
    try {
      const to = folderField.select.value;
      let id, undo;
      if (node) {
        const before = { title: node.title, url: node.url, note: bookmarkNoteOf(node.id), place: bookmarksViewPlace(node) };
        await chrome.bookmarks.update(node.id, isFolder ? { title } : { title, url: address });
        if (to && to !== node.parentId) await chrome.bookmarks.move(node.id, { parentId: to });
        id = node.id;
        undo = async () => {
          await chrome.bookmarks.update(id, isFolder ? { title: before.title } : { title: before.title, url: before.url });
          if (to !== before.place.parentId) await chrome.bookmarks.move(id, { parentId: before.place.parentId, index: before.place.index });
          if (note) state.bookmarkNotes = await setBookmarkNote(id, before.note, before.url);
          await reloadBookmarks();
        };
      } else {
        const made = await chrome.bookmarks.create({ parentId: to, title: title || (address ? siteOf(address) : ''), ...(isFolder ? {} : { url: address }) });
        id = made.id;
        undo = async () => { await (isFolder ? chrome.bookmarks.removeTree(id) : chrome.bookmarks.remove(id)).catch(() => {}); if (note) state.bookmarkNotes = await setBookmarkNote(id, '', address); await reloadBookmarks(); };
      }
      if (note) state.bookmarkNotes = await setBookmarkNote(id, note.value, address);
      bookmarksView.currentId = id;
      for (let parent = bookmarksView.byId.get(to); parent; parent = bookmarksView.byId.get(parent.parentId)) bookmarksView.open.add(parent.id); // where it went is shown
      if (bookmarksView.query || bookmarksView.filter) { bookmarksView.query = ''; bookmarksView.find.value = ''; bookmarksView.filter = null; }
      closeDialog();
      await reloadBookmarks();
      bookmarksViewSelect(bookmarksView.current);
      bookmarksViewRemember();
      toast(translate(node ? 'bookmarksViewSaved' : isFolder ? 'bookmarksViewFolderMade' : 'bookmarksViewMade'), null, { label: translate('undo'), run: undo });
    } catch (x) { save.disabled = false; toast(translate('bookmarksViewError'), x); }
  });
  showDialog('bookmark-edit', [form]);
  fancySelect(folderField.select);
  name.focus({ preventScroll: true });
  name.select();
}
// A folder's contents in order: by name (folders first, as Chrome sorts) or by when they were added (newest first).
async function bookmarksViewSort(node, by) {
  const bookmarksView = state.bookmarksView;
  const kids = node.kids.map((id) => bookmarksView.byId.get(id));
  const before = kids.map(bookmarksViewPlace);
  const collator = new Intl.Collator(uiLang(), { sensitivity: 'base', numeric: true });
  const sorted = [...kids].sort(by === 'name'
    ? (firstNode, secondNode) => (!firstNode.url !== !secondNode.url ? (firstNode.url ? 1 : -1) : collator.compare(firstNode.title, secondNode.title))
    : (firstNode, secondNode) => (secondNode.dateAdded || 0) - (firstNode.dateAdded || 0));
  for (const [i, childNode] of sorted.entries()) await chrome.bookmarks.move(childNode.id, { parentId: node.id, index: i });
  bookmarksView.open.add(node.id);
  bookmarksView.currentId = node.id;
  await reloadBookmarks();
  toast(translate('bookmarksViewSorted', { name: node.title || translate('untitled') }), null, { label: translate('undo'), run: () => bookmarksViewUnmove(before) });
}
// Ctrl+↑ / Ctrl+↓: the selected row one place up or down in its folder.
async function bookmarksViewNudge(bookmarkNode, direction) {
  const bookmarksView = state.bookmarksView;
  if (!bookmarkNode || bookmarkNode.fixed) return;
  // the folder's order as Chrome has it now (a quick second press can come before the tree is drawn again)
  const [node] = await chrome.bookmarks.get(bookmarkNode.id);
  const kids = await chrome.bookmarks.getChildren(node.parentId);
  const i = kids.findIndex((child) => child.id === bookmarkNode.id), j = i + direction;
  if (i < 0 || j < 0 || j >= kids.length) return;
  await chrome.bookmarks.move(bookmarkNode.id, { parentId: node.parentId, index: direction > 0 ? j + 1 : j }); // (Chrome's index: before the node now there)
  bookmarksView.currentId = bookmarkNode.id;
  await reloadBookmarks();
}
// A bookmark's ⋯ (a right-click, Shift+F10): open it (here, a new window, behind), see it big, copy, star, its note,
// snooze, tick it, edit, delete. A folder's: add a bookmark or a folder in it, open all (here, in a new window, as a tab
// group), sort, tick it, rename, delete; the archive's folder: the Archive view.
function bookmarksViewMenu(node, { anchor = null, at = null } = {}) {
  const bookmarksView = state.bookmarksView;
  const row = document.getElementById('bookmarks-view-' + node.id);
  if (!bookmarksView || !row) return;
  if (at) anchor = row;
  else if (!anchor) anchor = row.querySelector('[data-testid="quick-more"]') || row;
  const items = [];
  const pickItem = () => ({ icon: 'check', label: translate(bookmarksView.picked.has(node.id) ? 'bookmarksViewUnselect' : 'bookmarksViewSelect'), hint: 'Control+Space', run: () => bookmarksViewPick(node.id) });
  if (node.url) {
    const entry = bookmarkEntry(node), item = entry.item;
    const noteButtonElement = row.querySelector('[data-testid="quick-note"]');
    // (its shortcuts, as the search box takes them: bookmarksViewKey)
    items.push(...menuGroups([
      { icon: 'goto', label: translate('historyOpen'), hint: 'Enter', run: () => openPage(node.url) },
      { icon: 'window', label: translate('historyNewWindow'), error: translate('actionFailed'), run: () => reopenInWindow(item) },
      { icon: 'tab', label: translate('historyBehind'), hint: 'Control+Enter', error: translate('actionFailed'), run: () => historyBehind(item) },
      { icon: 'expand', label: translate('historyBig'), run: () => openBig(entry) },
    ], [
      { icon: 'star', label: translate(isStarred(node.url) ? 'unstar' : 'star'), run: () => star(entry) },
      { icon: 'note', label: translate(bookmarkNoteOf(node.id) ? 'noteEdit' : 'noteAdd'), run: () => bookmarksViewNote(node, noteButtonElement || anchor) },
      copyItem([{ title: node.title, url: node.url }]),
      snoozeItem([], anchor, (when) => snoozeClosed(item, when)),
    ], [
      pickItem(),
      { icon: 'brush', label: translate('bookmarksViewEdit'), hint: 'F2', error: translate('bookmarksViewError'), run: () => bookmarksViewEdit(node) },
      { icon: 'trash', label: translate('bookmarksViewDelete'), danger: true, error: translate('bookmarksViewError'), run: () => bookmarksViewDelete([node]) },
    ]));
  } else {
    const marks = bookmarksViewMarksIn(node).filter((mark) => openable(mark.url));
    if (node.archive) items.push({ icon: 'archive', label: translate('paletteOpenArchive'), error: translate('errorArchiveOpen'), run: () => { closeBookmarks(); return openArchive(); } }, null);
    items.push({ icon: 'plus', label: translate('bookmarksViewAddHere'), error: translate('bookmarksViewError'), run: () => bookmarksViewEdit(null, { parentId: node.id }) },
      { icon: 'folder', label: translate('bookmarksViewFolderHere'), error: translate('bookmarksViewError'), run: () => bookmarksViewEdit(null, { parentId: node.id, folder: true }) });
    if (marks.length) items.push(null,
      { icon: 'tab', label: translate('bookmarksViewOpenAll', { count: marks.length }), error: translate('actionFailed'), run: () => bookmarksViewOpenAll(marks) },
      { icon: 'window', label: translate('bookmarksViewOpenAllWindow'), error: translate('actionFailed'), run: () => bookmarksViewOpenAll(marks, { where: 'window' }) },
      { icon: 'plus', label: translate('bookmarksViewOpenAllGroup'), error: translate('actionFailed'), run: () => bookmarksViewOpenAll(marks, { where: 'group', name: node.title }) });
    if (node.kids.length > 1) items.push(null,
      { icon: 'sort', label: translate('bookmarksViewSortName'), error: translate('bookmarksViewError'), run: () => bookmarksViewSort(node, 'name') },
      { icon: 'clock', label: translate('bookmarksViewSortDate'), error: translate('bookmarksViewError'), run: () => bookmarksViewSort(node, 'date') });
    if (!node.fixed) items.push(null, pickItem(), { icon: 'brush', label: translate('bookmarksViewRename'), hint: 'F2', error: translate('bookmarksViewError'), run: () => bookmarksViewEdit(node) },
      { icon: 'trash', label: translate('bookmarksViewDeleteFolder'), danger: true, error: translate('bookmarksViewError'), run: () => bookmarksViewDelete([node]) });
  }
  menu(anchor, items, { back: bookmarksView.find, at });
}
// Open bookmarks: behind Windowful tabs, which stays (they join the open tabs), in a new window, or as a new tab group
// named after the folder. More than 15 at once asks first, and offers the other two ways.
async function bookmarksViewOpenAll(marks, { where = 'here', name = '', asked = false } = {}) {
  marks = marks.filter((mark) => mark && openable(mark.url));
  if (!marks.length) return;
  if (!asked && marks.length > BOOKMARKS_VIEW_CONFIRM) {
    return confirmDialog({
      title: translate('bookmarksViewOpenAsk', { count: marks.length }), text: translate('bookmarksViewOpenAskText'), testid: 'bookmarks-view-open-ask',
      actions: [
        { label: translate('bookmarksViewOpenAllWindow'), testid: 'bookmarks-view-open-ask-window', run: () => bookmarksViewOpenAll(marks, { where: 'window', name, asked: true }) },
        { label: translate('bookmarksViewOpenAllGroup'), testid: 'bookmarks-view-open-ask-group', run: () => bookmarksViewOpenAll(marks, { where: 'group', name, asked: true }) },
        { label: translate('bookmarksViewOpenAsk', { count: marks.length }), className: 'primary', testid: 'bookmarks-view-open-ask-ok', run: () => bookmarksViewOpenAll(marks, { where, name, asked: true }) },
      ],
    });
  }
  if (where === 'window') {
    await chrome.windows.create({ url: marks.map((mark) => mark.url), focused: false });
  } else {
    const ids = [];
    for (const mark of marks) ids.push((await chrome.tabs.create({ url: mark.url, windowId: CONTEXT.sourceWindow, active: false })).id);
    if (where === 'group' && chrome.tabGroups) {
      const group = await chrome.tabs.group({ tabIds: ids, createProperties: { windowId: CONTEXT.sourceWindow } });
      await chrome.tabGroups.update(group, { title: name || '' }).catch(() => {});
    }
  }
  if (state.bookmarksView) { state.bookmarksView.picked.clear(); drawBookmarks(); }
  toast(where === 'window' ? translate('bookmarksViewOpenedWindow', { count: marks.length }) : translate('openedCount', { count: marks.length }));
  await reload();
}
// Stars are Windowful tabs' own (on this computer); bookmarks are Chrome's (they sync). "Bookmark stars": every starred page
// not bookmarked yet, into a "Windowful tabs stars" folder in Other bookmarks. Undo takes the folder out again.
function bookmarksViewStarsToImport() {
  const bookmarksView = state.bookmarksView;
  const have = new Set([...bookmarksView.byId.values()].filter((node) => node.url).map((node) => normalizeUrl(node.url)));
  return Object.values(state.stars || {}).filter((star) => star && star.u && openable(star.u) && !have.has(normalizeUrl(star.u)));
}
async function bookmarksViewImportStars() {
  const bookmarksView = state.bookmarksView;
  const stars = bookmarksViewStarsToImport();
  if (!stars.length) return;
  const other = bookmarksView.tops.map((id) => bookmarksView.byId.get(id)).find((node) => /other/i.test(node.title)) || bookmarksView.byId.get(bookmarksView.tops[bookmarksView.tops.length - 1]);
  const folder = await chrome.bookmarks.create({ parentId: other.id, title: translate('bookmarksViewStarsFolder') });
  for (const star of stars) await chrome.bookmarks.create({ parentId: folder.id, title: star.ti || siteOf(star.u), url: star.u });
  bookmarksView.open.add(other.id);
  bookmarksView.open.add(folder.id);
  bookmarksView.currentId = folder.id;
  await reloadBookmarks();
  toast(translate('bookmarksViewStarsDone', { count: stars.length }), null, { label: translate('undo'), run: async () => { await chrome.bookmarks.removeTree(folder.id).catch(() => {}); await reloadBookmarks(); } });
}
// While the bookmarks are open they have the keyboard (a menu, a small card or a dialog over them keeps its own). The
// search box types, except ↑ ↓ PgUp PgDn (Home / End and ← → while it is empty), Enter, Ctrl+Enter, Ctrl+Space,
// Ctrl+↑ ↓, Shift+F10 and Esc. Out of it, Space shows a bookmark big (opens a folder), Del deletes (the ticked rows, or
// the selected one), F2 edits, * opens every folder beside. Esc empties the box (or the filter), then unticks, then
// closes. Typing anywhere goes to the box.
function bookmarksViewKey(event) {
  const key = event.key, bookmarksView = state.bookmarksView;
  const target = event.target instanceof Element ? event.target : null;
  if (!bookmarksView || (target && target.closest('.menu, .popover'))) return;
  if (MODIFIERS.has(key)) return;
  if (target && target.closest('.bookmarks-view-tools button') && (key === 'Enter' || key === ' ')) return; // the bar's buttons press
  const inBox = target === bookmarksView.find;
  const empty = !bookmarksView.find.value;
  const ctrlOrMeta = event.ctrlKey || event.metaKey;
  const stop = () => { event.preventDefault(); event.stopPropagation(); };
  if (key === 'Escape') {
    stop();
    if (bookmarksView.find.value || bookmarksView.filter) { bookmarksView.find.value = ''; bookmarksView.filter = null; bookmarksViewFind(''); bookmarksView.find.focus({ preventScroll: true }); return; }
    if (bookmarksView.picked.size) { bookmarksView.picked.clear(); drawBookmarks(); return; }
    return closeBookmarks();
  }
  const isNavigationKey = ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Enter'].includes(key) || ((key === 'Home' || key === 'End' || key === 'ArrowLeft' || key === 'ArrowRight') && (!inBox || empty))
    || (key === ' ' && ctrlOrMeta) || (key === 'F10' && event.shiftKey) || key === 'ContextMenu' || key === 'F2' || (ctrlOrMeta && key.toLowerCase() === 'a' && (!inBox || empty));
  if (inBox && !isNavigationKey) return; // typing
  if (!inBox && key.length === 1 && key !== ' ' && key !== '*' && !ctrlOrMeta && !event.altKey) { bookmarksView.find.focus({ preventScroll: true }); return; } // typing goes to the box
  stop();
  if (ctrlOrMeta && !event.shiftKey && !event.altKey && event.code === 'KeyZ') { if (!event.repeat) toastUndo(); return; }
  if (key === 'Enter') bookmarksView.flushFind(); // typed just now: the search first, then what it found
  const row = bookmarksView.rows[bookmarksView.current];
  if (ctrlOrMeta && (key === 'ArrowUp' || key === 'ArrowDown')) { if (row && !event.repeat) bookmarksViewNudge(row.n, key === 'ArrowDown' ? 1 : -1).catch((error) => toast(translate('bookmarksViewError'), error)); return; }
  if (key === 'ArrowDown' || key === 'ArrowUp') return bookmarksViewSelect(bookmarksView.current + (key === 'ArrowDown' ? 1 : -1));
  if (key === 'PageDown' || key === 'PageUp') return bookmarksViewSelect(bookmarksView.current + (key === 'PageDown' ? 10 : -10));
  if (key === 'Home') return bookmarksViewSelect(0);
  if (key === 'End') return bookmarksViewSelect(bookmarksView.rows.length - 1);
  if (ctrlOrMeta && key.toLowerCase() === 'a') { bookmarksView.rows.forEach((x) => { if (!x.n.fixed) bookmarksView.picked.add(x.n.id); }); drawBookmarks(); elements.live.textContent = translate('bookmarksViewSelected', { count: bookmarksView.picked.size }); return; }
  if (!row) return;
  if (key === 'ArrowRight' || key === 'ArrowLeft') {
    const node = row.n, open = !node.url && (bookmarksView.query.trim() || bookmarksView.filter || bookmarksView.open.has(node.id));
    if (ahead(key) > 0) { if (!node.url && !open) return bookmarksViewToggle(node.id, true); if (!node.url && node.kids.length) return bookmarksViewSelect(bookmarksView.current + 1); return; }
    if (!node.url && open && !bookmarksView.query.trim() && !bookmarksView.filter) return bookmarksViewToggle(node.id, false);
    const up = bookmarksView.rows.findIndex((x) => x.n.id === node.parentId);
    if (up >= 0) bookmarksViewSelect(up);
    return;
  }
  if (key === 'Enter') {
    if (!row.n.url) return bookmarksViewToggle(row.n.id);
    if (!keysAllowed()) return finish('cancel');
    if (ctrlOrMeta) return historyBehind(bookmarkEntry(row.n).item).catch((error) => toast(translate('actionFailed'), error)); // Ctrl+Enter: behind, Windowful tabs stays
    return openPage(row.n.url);
  }
  if (key === ' ' && ctrlOrMeta) return bookmarksViewPick(row.n.id);
  if (key === 'ContextMenu' || (key === 'F10' && event.shiftKey)) { if (!event.repeat) bookmarksViewMenu(row.n); return; }
  if (key === 'F2') return bookmarksViewEdit(row.n).catch((error) => toast(translate('bookmarksViewError'), error));
  if (inBox) return;
  if (key === ' ') return row.n.url ? openBig(bookmarkEntry(row.n)) : bookmarksViewToggle(row.n.id);
  if (key === '*') return bookmarksViewOpenSiblings();
  if (key === 'Delete' || (IS_MAC && event.metaKey && key === 'Backspace')) {
    if (event.repeat) return;
    return bookmarksViewDelete(bookmarksView.picked.size ? [...bookmarksView.picked].map((id) => bookmarksView.byId.get(id)) : [row.n]).catch((error) => toast(translate('bookmarksViewError'), error));
  }
}

// The quick buttons on a tab's card (shown on hover): the ones used most, pin,
// snooze, archive and the note, then ⋯ for everything else (its menu). Pin is the contextual fourth: a tab
// that plays sound already has its mute button in the header (the speaker), so a second one here would only
// repeat it, and a silent tab has nothing to mute.
function quickActions(entry) {
  const tab = entry.tab;
  const box = makeElement('div', 'quick', null, 'card-quick-actions');
  const makeButton = (icon, title, action, errorMessage) => {
    const button = makeElement('button', 'quick-button', null, 'quick-' + icon);
    button.type = 'button';
    button.title = title;
    button.setAttribute('aria-label', title);
    button.append(svgOf(ICON[icon]));
    button.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) action().catch((x) => toast(errorMessage, x)); });
    return button;
  };
  const pin = makeButton('pin', translate(tab.pinned ? 'tabUnpin' : 'tabPin'), () => togglePin(tab), translate('errorPin'));
  const snooze = makeButton('clock', translate('snoozeThis'), async () => snoozeMenu([tab], snooze), translate('errorSnooze'));
  const archive = makeButton('archive', translate('tabArchiveTip'), () => archiveTabs([tab]), translate('errorArchive'));
  const more = makeButton('more', translate('cardMenu'), async () => cardMenu(entry, { anchor: more }), translate('actionFailed'));
  more.setAttribute('aria-haspopup', 'menu');
  if (tab.pinned) pin.classList.add('on'); // on: like a note button with a note
  box.append(pin, snooze, archive, noteButton(entry), more); // ⋯ last: always in the same place
  return box;
}

// A recently closed card's quick buttons: its note (a closed tab keeps the note of its page) and ⋯ for its menu.
function closedQuick(entry) {
  const box = makeElement('div', 'quick', null, 'card-quick-actions');
  if (entry.item.kind !== 'window') box.append(noteButton(entry));
  const more = makeElement('button', 'quick-button', null, 'quick-more');
  more.type = 'button';
  more.title = translate('cardMenu');
  more.setAttribute('aria-label', translate('cardMenu'));
  more.setAttribute('aria-haspopup', 'menu');
  more.append(svgOf(ICON.more));
  more.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) cardMenu(entry, { anchor: more }); });
  box.append(more);
  return box;
}

// A card's menu: everything its buttons do and more, for the keyboard on the selected card (Shift+F10 or the menu key), for
// the mouse from its ⋯ button (`anchor`) or a right-click (`at`, the pointer); a card without buttons (Settings -> Cards)
// has all of it here. Each item calls the same function as its button. Its first view stays short: what is done most first,
// in groups, the families (copying, moving, snoozing, the rarer actions, closing several tabs) in submenus; each item shows
// the shortcut that does the same. The card becomes the selected one (those shortcuts act on it), and the focus goes back
// to the search box.
let menuKeyAt = 0; // when the key that opens it was last pressed
function cardMenu(entry = state.entries[state.selected], { anchor = null, at = null } = {}) {
  const i = state.entries.indexOf(entry);
  const card = i >= 0 ? cardAt(i) : null;
  if (!entry || !card) return;
  // From the keyboard (Shift+F10, the menu key): it drops down from the card's ⋯ button, as a click on it would open
  // it, or from the card's header when that button isn't shown; never from under the whole card.
  if (at) anchor = card; // (a right-click: it opens at the pointer)
  else if (!anchor) {
    const more = card.querySelector('[data-testid="quick-more"]');
    anchor = more && more.getClientRects().length ? more : card.querySelector('.head') || card;
  }
  if (i !== state.selected) select(i, { scroll: false });
  const build = { tab: tabMenuItems, group: groupMenuItems, closed: closedMenuItems, member: memberMenuItems, snoozed: snoozedMenuItems, star: starMenuItems }[entry.kind];
  const items = build ? build(entry, card, anchor) : NONE;
  if (items.length) menu(anchor, items, { back: elements.search, at });
}
// The items several cards' menus share. Star (Alt+S stars the selected card).
const starItem = (entry) => ({ icon: 'star', label: translate(isStarred(entry.url) ? 'unstar' : 'star'), hint: 'Alt+S', run: () => star(entry) });
// "Add a note" / "Edit note": its card opens at the card's note button, or at its title when the card shows no buttons
// (Settings -> Cards); the button shows the note after.
function noteItem(url, card) {
  const button = card.querySelector('.quick-button.note');
  const at = button && button.getClientRects().length ? button : card.querySelector('.head') || card;
  return { icon: 'note', label: translate(noteOf(url) ? 'noteEdit' : 'noteAdd'), run: () => notePopover(url, at, null, button) };
}
// "Copy ▸": a page's link, its title and link as Markdown, its title; several pages' links, and as Markdown.
function copyItem(pages) {
  const one = pages.length === 1;
  return { icon: 'link', label: translate('menuCopy'), submenu: () => [
    { icon: 'link', label: translate(one ? 'copyLink' : 'actionCopy'), error: translate('copyFailed'), run: () => copyLinks(pages, 'plain') },
    { icon: 'markdown', label: translate(one ? 'paletteCopyMarkdown' : 'actionCopyMarkdown'), error: translate('copyFailed'), run: () => copyLinks(pages, 'markdown') },
    ...(one ? [{ icon: 'title', label: translate('copyTitle'), error: translate('copyFailed'), run: () => copyLinks(pages, 'title') }] : []),
  ] };
}
// "Snooze ▸": its times, then "Pick a time…" (at `anchor`). `run(at)`: what snoozing does (see snoozeItems).
const snoozeItem = (tabs, anchor, run) => ({ icon: 'clock', label: translate('actionSnooze'), error: translate('errorSnooze'), submenu: () => snoozeItems(tabs, anchor, run) });

// An open tab's: star, pin, name, note; its workspace, where it goes, copying; snoozing, archiving, sleeping (and muting, while
// it plays or is muted); More ▸ (the rest); closing it, and the tabs around it (Close multiple tabs ▸).
function tabMenuItems(entry, card, anchor) {
  const tab = entry.tab;
  const site = siteTabs(tab), siteName = siteScope(entry.url).name;
  const others = tabsBeside(tab, 'others'), right = tabsBeside(tab, 'right'), left = tabsBeside(tab, 'left');
  const sound = tab.audible || isMuted(tab);
  const mute = { icon: isMuted(tab) ? 'speaker' : 'muted', label: translate(isMuted(tab) ? 'tabUnmute' : 'tabMute'), error: translate('errorMute'), run: () => toggleMute(tab) };
  // The tabs around it (never pinned ones; Undo brings them back): the others, and, when it has some on both sides, those to
  // its right and to its left; its site's.
  const closeSeveral = [
    others.length > 0 && { icon: 'close', label: translate('tabCloseOthers', { count: others.length }), danger: true, error: translate('errorClose'), run: () => closeBeside(tab, 'others') },
    right.length > 0 && left.length > 0 && { icon: 'close', label: translate('tabCloseRight', { count: right.length }), danger: true, error: translate('errorClose'), run: () => closeBeside(tab, 'right') },
    right.length > 0 && left.length > 0 && { icon: 'close', label: translate('tabCloseLeft', { count: left.length }), danger: true, error: translate('errorClose'), run: () => closeBeside(tab, 'left') },
    site.length > 1 && { icon: 'close', label: translate('siteClose', { count: site.length, site: siteName }), danger: true, error: translate('errorClose'), run: () => closeMany(siteTabs(tab)) },
  ].filter(Boolean);
  return menuGroups([
    starItem(entry),
    { icon: 'pin', label: translate(tab.pinned ? 'tabUnpin' : 'tabPin'), error: translate('errorPin'), run: () => togglePin(tab) },
    { icon: 'rename', label: translate('renameTab'), hint: 'F2', run: () => renameTab(entry) },
    noteItem(entry.url, card),
  ], [
    ...workspaceItemsOf(tab, anchor),
    { icon: 'window', label: translate('tabMoveTo'), error: translate('errorMove'), submenu: async () => [...await moveItems([tab], anchor, { keyed: true }), ...workspaceMoveItems(tab)] },
    copyItem([tab]),
  ], [
    snoozeItem([tab], anchor),
    { icon: 'archive', label: translate('tabArchive'), error: translate('errorArchive'), run: () => archiveTabs([tab]) },
    !tab.active && !tab.discarded && { icon: 'moon', label: translate(state.toSleep.has(tab.id) ? 'sleepUndo' : 'sleepThis'), error: translate('errorSleep'), run: () => sleepTabs([tab]) },
    sound && mute,
  ], [
    { icon: 'more', label: translate('actionMore'), submenu: () => menuGroups([
      { icon: 'reload', label: translate('tabReload'), error: translate('errorReload'), run: () => reloadTab(tab) },
      { icon: 'duplicate', label: translate('tabDuplicate'), error: translate('errorDuplicate'), run: () => duplicateTab(tab) },
      !sound && mute,
    ], [
      { icon: 'goto', label: translate('relatedShow'), hint: 'Alt+L', run: () => showRelated(entry) },
      !entry.preview && canCapture(tab) && !state.previewPending.has(tab.id) && { icon: 'camera', label: translate('capturePreview'), hint: 'Alt+P', error: translate('captureFailed'), run: () => captureOne(entry) },
      isWorthReopening(entry.url) && { icon: 'bookmark', label: translate('markMenu'), error: translate('markError'), run: () => bookmarkDialog([pageOf(tab)]) },
      { icon: 'check', label: translate(state.picked.has(tab.id) ? 'menuUnselect' : 'menuSelect'), hint: 'Control+Space', run: () => pick(entry) },
    ], [
      site.length > 1 && { icon: 'plus', label: translate('siteGroup', { count: site.length, site: siteName }), error: translate('actionFailed'), run: () => groupSite(tab) },
      { icon: 'moon', label: translate('sleepOthers'), error: translate('errorSleep'), run: () => sleepOthers(tab) },
      { icon: 'muted', label: translate('muteOthers'), error: translate('errorMute'), run: () => muteOthers(tab) },
    ]) },
  ], [
    { icon: 'close', label: translate('tabClose'), danger: true, hint: 'Delete', error: translate('errorClose'), run: () => closeTab(entry) },
    closeSeveral.length > 0 && { icon: 'close', label: translate('menuCloseMany'), danger: true, submenu: () => closeSeveral },
  ]);
}
// A tab group's tile: open it, name it; its workspace, where it goes, copying; snoozing, archiving, sleeping its tabs; More ▸
// (collapsing, muting, bookmarking, ticking); out of the group, or closed. All of them act on the whole group, also when a
// filter shows only some of its tabs (as the palette's do).
function groupMenuItems(entry, card, anchor) {
  const whole = groupEntry(entry.group), tabs = whole.tabs, group = entry.group;
  const allMuted = tabs.every(isMuted), added = adding(tabs.filter((x) => isMemberUrl(urlOf(x))));
  return menuGroups([
    { icon: 'goto', label: translate('groupOpen'), hint: 'Enter', run: () => enterGroup(group.id) },
    { icon: 'brush', label: translate('groupEdit'), run: () => editGroup(group, anchor) },
  ], [
    added.count > 0 && { icon: 'windows', label: translate('workspaceAddTo'), hint: state.picked.size ? undefined : 'Alt+A', submenu: () => addToWorkspaceItems(added, anchor) },
    { icon: 'window', label: translate('tabMoveTo'), error: translate('errorMove'), submenu: () => groupMoveItems(whole) },
    copyItem(tabs),
  ], [
    snoozeItem(tabs, anchor),
    { icon: 'archive', label: translate('actionArchive'), error: translate('errorArchive'), run: () => archiveTabs(tabs) },
    { icon: 'moon', label: translate('actionSleep'), error: translate('errorSleep'), run: () => sleepTabs(tabs) },
  ], [
    { icon: 'more', label: translate('actionMore'), submenu: () => menuGroups([
      { icon: 'chevron', label: translate(group.collapsed ? 'groupExpand' : 'groupCollapse'), error: translate('actionFailed'), run: () => collapseGroup(group) },
      { icon: allMuted ? 'speaker' : 'muted', label: translate(allMuted ? 'actionUnmute' : 'actionMute'), error: translate('errorMute'), run: () => muteTabs(tabs) },
    ], [
      { icon: 'bookmark', label: translate('markMenu'), error: translate('markError'), run: () => bookmarkDialog(tabs.filter((x) => isWorthReopening(urlOf(x))).map(pageOf), { folder: groupName(group) }) },
      { icon: 'check', label: translate(entry.tabs.length && entry.tabs.every((x) => state.picked.has(x.id)) ? 'menuUnselect' : 'menuSelect'), hint: 'Control+Space', run: () => pick(entry) },
    ]) },
  ], [
    { icon: 'tab', label: translate('groupUngroup'), error: translate('actionFailed'), run: () => ungroup(whole) },
    { icon: 'close', label: translate('groupClose'), danger: true, hint: 'Delete', error: translate('errorClose'), run: () => closeMany(tabs) },
  ]);
}
// A tile's "Move to ▸": a new window; the start or the end of its window (unless it is there already).
function groupMoveItems(whole) {
  const group = whole.group, strip = state.tabs.filter((x) => x.windowId === group.windowId).sort(byIndex), loose = strip.filter((x) => !x.pinned);
  return menuGroups([
    { icon: 'plus', label: translate('paletteNewWindow'), error: translate('errorMove'), run: () => groupToWindow(whole) },
  ], [
    loose.length > 0 && loose[0].groupId !== group.id && { icon: 'previous', label: translate('moveStart'), hint: 'Alt+Shift+Home', error: translate('errorMove'), run: () => nudgeEntry(whole, 'start') },
    loose.length > 0 && loose.at(-1).groupId !== group.id && { icon: 'next', label: translate('moveEnd'), hint: 'Alt+Shift+End', error: translate('errorMove'), run: () => nudgeEntry(whole, 'end') },
  ]);
}
// A recently closed tab's: reopen it (here, in a new window, behind); star, note; copy, snooze, archive, bookmark; off the
// list. A closed window's: reopen it, copy or bookmark its pages, off the list.
function closedMenuItems(entry, card, anchor) {
  const closedItem = entry.item, isWindow = closedItem.kind === 'window';
  const pages = closedItem.fields.map(([title, url]) => ({ title: title || '', url }));
  return menuGroups([
    { icon: 'history', label: translate(isWindow ? 'closedReopenWindow' : 'closedReopen'), hint: 'Enter', run: () => restoreClosed(closedItem) },
    !isWindow && { icon: 'window', label: translate('closedNewWindow'), error: translate('actionFailed'), run: () => reopenInWindow(closedItem) },
    !isWindow && { icon: 'tab', label: translate(closedItem.session ? 'closedBackgroundFresh' : 'closedBackground'), error: translate('actionFailed'), run: () => reopenBehind(closedItem) }, // (behind Windowful tabs it opens afresh: Chrome's restore, with the history, would show it)
  ], [
    !isWindow && starItem(entry),
    !isWindow && noteItem(closedItem.url, card),
  ], [
    copyItem(pages),
    !isWindow && snoozeItem([], anchor, (at) => snoozeClosed(closedItem, at)),
    !isWindow && { icon: 'archive', label: translate('tabArchive'), error: translate('errorArchive'), run: () => archiveClosed(closedItem) },
    { icon: 'bookmark', label: translate('markMenu'), error: translate('markError'), run: () => bookmarkDialog(pages) },
  ], [
    { icon: 'close', label: translate('closedRemove'), danger: true, hint: 'Delete', run: () => forgetClosed(entry) },
  ]);
}
// A workspace's closed tab: open it (here, behind, in a new window); star, name, note; copy, into another workspace; out of
// its workspace.
function memberMenuItems(entry, card, anchor) {
  const workspace = workspaceById(entry.workspaceId), page = pageOfEntry(entry);
  const others = state.workspaces.filter((x) => x.id !== entry.workspaceId);
  return menuGroups([
    { icon: 'history', label: translate('closedReopen'), hint: 'Enter', error: translate('actionFailed'), run: () => openMembers(entry.workspaceId, [entry.member.id]) },
    { icon: 'tab', label: translate('closedBackground'), hint: 'Control+Enter', error: translate('actionFailed'), run: () => openMembers(entry.workspaceId, [entry.member.id], { focus: false }) },
    { icon: 'window', label: translate('closedNewWindow'), error: translate('actionFailed'), run: () => openMembers(entry.workspaceId, [entry.member.id], { where: 'new' }) },
  ], [
    starItem(entry),
    { icon: 'rename', label: translate('renameTab'), hint: 'F2', run: () => renameTab(entry) },
    noteItem(entry.url, card),
  ], [
    copyItem([page]),
    others.length > 0 && { icon: 'windows', label: translate('memberMoveTo'), submenu: () => moveMemberItems(entry.workspaceId, entry.member) },
  ], [
    workspace && { icon: 'trash', label: translate('memberRemove', { name: workspaceLabel(workspace) }), danger: true, hint: 'Delete', run: () => removeMemberCard(entry) },
  ]);
}
// A snoozed tab's: open it now; star, copy; cancel the snooze.
function snoozedMenuItems(entry) {
  return menuGroups([
    { icon: 'goto', label: translate('snoozedOpenNow'), hint: 'Enter', run: () => choose(state.entries.indexOf(entry)) },
  ], [
    starItem(entry),
    copyItem([{ url: entry.item.url, title: entry.item.title || '' }]),
  ], [
    { icon: 'close', label: translate('cancelSnooze'), danger: true, hint: 'Delete', run: () => closeTab(entry) },
  ]);
}
// A starred page that isn't open: open it (here, behind, in a new window); copy; unstar it.
function starMenuItems(entry) {
  const item = entry.item;
  return menuGroups([
    { icon: 'goto', label: translate('historyOpen'), hint: 'Enter', run: () => choose(state.entries.indexOf(entry)) },
    { icon: 'tab', label: translate('historyBehind'), error: translate('actionFailed'), run: () => historyBehind(item) },
    { icon: 'window', label: translate('historyNewWindow'), error: translate('actionFailed'), run: () => reopenInWindow(item) },
  ], [
    copyItem([{ url: item.url, title: item.title || '' }]),
  ], [
    starItem(entry),
  ]);
}

// ---- a note on a tab (kept by its address, like stars). The button is accent-coloured while there is
// a note and hovering it shows the note; with no note it shows no tooltip at all (not even the card's).
const noteOf = (url) => (url ? noteAt(urlKey(url)) : '');
const noteAt = (key) => (state.notes[key] || {}).n || ''; // (by its address as kept: urlKey)
function paintNote(button, text) {
  button.classList.toggle('on', !!text);
  button.dataset.note = text; // shown by our own tooltip (noteTip), quicker than Chrome's and in Windowful tabs' style
  button.title = ''; // no Chrome tooltip here, not even the card's
  button.setAttribute('aria-label', text ? translate('noteEdit') + ': ' + text : translate('noteAdd'));
}
function noteButton(entry) {
  const button = makeElement('button', 'quick-button note', null, 'quick-note');
  button.type = 'button';
  button.append(svgOf(ICON.note));
  paintNote(button, noteOf(entry.url));
  button.addEventListener('click', (event) => { event.stopPropagation(); hideTip(); if (pointerAllowed()) notePopover(entry.url, button); });
  button.addEventListener('mouseenter', () => noteTip(button));
  button.addEventListener('focus', () => { if (button.matches(':focus-visible')) noteTip(button); });
  button.addEventListener('mouseleave', hideTipSoon); // a moment to move onto the tooltip itself (it stays while hovered)
  button.addEventListener('blur', hideTip);
  return button;
}

// The note tooltip: shows 150 ms after the pointer reaches a note button that has a note (Chrome's
// own waits about half a second), below the button, or above it when there is no room. It stays while
// the pointer is on it (to read or select a long note), and Esc hides it.
const TIP_DELAY_MILLISECONDS = 150;
const DATE_TIP_DELAY_MILLISECONDS = 500; // the history's "last opened" tag: only when the pointer stays on it
let tipTimer = null;
let tipHide = null;
function noteTip(button) {
  if (document.querySelector('.note-popover')) return;
  showTip(button, translate('noteTitle'), button.dataset.note, 'note-tooltip');
}
// Our tooltip under (or over) `b`, a moment (`delay` ms) after the pointer reaches it: a heading and a text. It stays
// while the pointer is on it. `testid` names its parts (`testid`, -title, -text).
function showTip(anchor, title, text, testid, delay = TIP_DELAY_MILLISECONDS) {
  clearTimeout(tipTimer);
  clearTimeout(tipHide);
  if (!text) return;
  tipTimer = setTimeout(() => {
    if (!anchor.isConnected) return;
    hideTip();
    const tip = makeElement('div', 'tip', null, testid);
    tip.setAttribute('role', 'tooltip');
    tip.append(makeElement('span', 'tip-heading', title, testid + '-title'), makeElement('span', 'tip-text', text, testid + '-text'));
    tip.addEventListener('mouseenter', () => clearTimeout(tipHide));
    tip.addEventListener('mouseleave', hideTipSoon);
    elements.app.append(tip);
    const bounds = anchor.getBoundingClientRect(), tipWidth = tip.offsetWidth, tipHeight = tip.offsetHeight;
    tip.style.left = Math.max(8, Math.min(window.innerWidth - tipWidth - 8, bounds.left + bounds.width / 2 - tipWidth / 2)) + 'px';
    const below = bounds.bottom + 8 + tipHeight <= window.innerHeight - 8;
    tip.style.top = (below ? bounds.bottom + 8 : Math.max(8, bounds.top - tipHeight - 8)) + 'px';
    tip.classList.add(below ? 'below' : 'above');
  }, delay);
}
function hideTip() {
  clearTimeout(tipTimer);
  clearTimeout(tipHide);
  document.querySelectorAll('.tip').forEach((x) => x.remove());
}
function hideTipSoon() {
  clearTimeout(tipTimer);
  clearTimeout(tipHide);
  tipHide = setTimeout(hideTip, TIP_DELAY_MILLISECONDS);
}
// Click the note button: a small card with a text box opens below it. Closing it (click elsewhere,
// Esc, or the button again) saves what is written; it is also saved while typing, because picking
// a tab closes Windowful tabs straight away. An empty box removes the note.
// `noteStore`: whose note it is, for a bookmark's (kept by the bookmark: { get, set, label, hint }); else the page's (url).
// `button`: the note button that shows it after (when the card opens elsewhere: a card's menu on a card without buttons).
function notePopover(url, anchor, noteStore = null, button = anchor) {
  if (!noteStore && !canKeep(url)) { closePops(); return toast(translate('urlTooLong')); } // (what was written would be lost)
  const get = noteStore ? noteStore.get : () => noteOf(url);
  const put = noteStore ? noteStore.set : (text) => setNote(url, text).then((notes) => { state.notes = notes; });
  const label = noteStore ? noteStore.label : translate('noteTitle');
  const open = document.querySelector('.note-popover');
  closePops();
  if (open && open.anchor === anchor) return; // the same button again: just close it
  const popover = makeElement('div', 'popover note-popover', null, 'note-popover');
  popover.anchor = anchor;
  // × goes back to what had the focus: its note button (clicked), or the search box (the card's menu).
  const back = document.activeElement && document.activeElement !== document.body ? document.activeElement : elements.search;
  popover.setAttribute('role', 'dialog');
  popover.setAttribute('aria-label', label);
  const box = makeElement('textarea', '', null, 'note-input');
  box.value = get();
  box.placeholder = translate('notePlaceholder');
  box.maxLength = LIMITS.NOTE_MAX;
  box.setAttribute('aria-label', label);
  // Top right: "Clear" (red; removes the note, the card stays open to write a new one; shown while there is
  // text), then × (closes the card, keeping what was written).
  const clear = makeElement('button', 'note-clear', translate('noteClearButton'), 'note-clear');
  clear.type = 'button';
  clear.title = translate('noteClear');
  clear.hidden = !box.value;
  clear.addEventListener('click', (event) => { event.stopPropagation(); box.value = ''; clear.hidden = true; clearTimeout(timer); save(); box.focus(); });
  const x = makeElement('button', 'note-close', null, 'note-close');
  x.type = 'button';
  x.title = translate('noteCloseButton');
  x.setAttribute('aria-label', translate('noteCloseButton'));
  x.append(svgOf(ICON.close));
  x.addEventListener('click', (event) => { event.stopPropagation(); popover.close(); (back.isConnected ? back : elements.search).focus({ preventScroll: true }); });
  const tools = makeElement('div', 'note-tools', null, 'note-tools');
  tools.append(clear, x);
  popover.append(makeElement('label', '', label, 'note-label'), tools, box, makeElement('p', 'popover-fine-print', noteStore ? noteStore.hint : translate('noteHint'), 'note-hint'));
  const save = () => put(box.value).then(() => { if (button && button.classList.contains('note')) paintNote(button, get()); }).catch(() => {});
  let timer = null;
  box.addEventListener('input', () => { clear.hidden = !box.value; clearTimeout(timer); timer = setTimeout(save, 400); });
  const outside = (event) => { if (!popover.contains(event.target) && event.target !== anchor && !anchor.contains(event.target)) popover.close(); };
  const firstLine = noteStore ? '' : noteFirstLine(get());
  popover.close = () => {
    clearTimeout(timer);
    document.removeEventListener('mousedown', outside, true);
    popover.remove();
    // The page's cards show its note's first line (Settings -> Cards): once it is another, they are drawn again with it.
    save().then(() => { if (!noteStore && !state.done && preference('showNotePreview') !== false && noteFirstLine(get()) !== firstLine) redraw((entry) => !!entry.url && urlKey(entry.url) === urlKey(url)); });
  };
  popover.addEventListener('click', (event) => event.stopPropagation());
  popover.addEventListener('keydown', (event) => { if (event.key === 'Escape' && event.target !== box) { event.preventDefault(); popover.close(); (back.isConnected ? back : elements.search).focus({ preventScroll: true }); } });
  elements.app.append(popover);
  dropFrom(popover, anchor.getBoundingClientRect());
  setTimeout(() => { document.addEventListener('mousedown', outside, true); box.focus(); box.setSelectionRange(box.value.length, box.value.length); }, 0);
}

// ---- a tab's own name (its menu's Rename…, F2): shown instead of its page's title wherever Windowful tabs shows that page
// (its card, the search's results, the big preview, Recently closed, the archive...), never in the browser's own tab
// strip; the tooltip keeps the page's title, and the search finds the tab by either. Kept by address (utils/store.js
// setTitle), like a note: every tab of that page has it, after a restart too.
const customTitle = (url) => (url ? customTitleAt(urlKey(url)) : '');
const customTitleAt = (key) => (state.titles[key] || {}).n || ''; // (by its address as kept: urlKey)
const tabTitle = (tab) => customTitle(urlOf(tab)) || tab.title || '';
// A small card at the tab's title: its name, selected. Enter saves it; Esc or a press outside leaves it as it was. "Use the
// page's title" takes the name off (so does saving it empty, or saving the page's own title).
function renameTab(entry) {
  if (!entry || (entry.kind !== 'tab' && entry.kind !== 'member') || state.done) return;
  // (a workspace's closed tab: its page, as kept)
  const tab = entry.kind === 'tab' ? entry.tab : { url: entry.member.url, title: entry.member.title }, url = urlOf(tab);
  if (!canKeep(url)) return toast(translate('urlTooLong'));
  closePops();
  hideTip();
  const i = state.entries.indexOf(entry);
  const card = i >= 0 ? cardAt(i) : null;
  const anchor = (card && card.querySelector('[data-testid="card-title"]')) || card || elements.search;
  const popover = makeElement('form', 'popover rename-popover', null, 'rename-editor');
  popover.setAttribute('role', 'dialog');
  popover.setAttribute('aria-modal', 'true');
  popover.setAttribute('aria-labelledby', 'rename-heading');
  const label = makeElement('label', '', translate('renameTitle'), 'rename-title');
  label.id = 'rename-heading';
  label.htmlFor = 'rename-name';
  const input = makeElement('input', '', null, 'rename-name');
  input.id = 'rename-name';
  input.value = tabTitle(tab);
  input.placeholder = tab.title || siteOf(url); // (what it is called without a name)
  input.maxLength = LIMITS.TITLE_MAX;
  input.autocomplete = 'off';
  input.spellcheck = false;
  const before = customTitle(url);
  const reset = makeElement('button', 'button quiet', translate('renameReset'), 'rename-reset');
  reset.type = 'button';
  reset.hidden = !before;
  const save = makeElement('button', 'button primary', translate('renameSave'), 'rename-save');
  save.type = 'submit';
  const row = makeElement('div', 'row', null, 'rename-buttons');
  row.append(reset, makeElement('span', 'grow', null, 'rename-spacer'), save);
  popover.append(label, input, makeElement('p', 'popover-fine-print', translate('renameNote'), 'rename-note'), row);
  const outside = (event) => { if (!popover.contains(event.target)) popover.close(); };
  popover.close = (refocus = true) => {
    if (!popover.isConnected) return;
    popover.remove();
    document.removeEventListener('mousedown', outside, true);
    if (refocus) elements.search.focus({ preventScroll: true }); // (a card's parts take no focus)
  };
  const keep = (name) => {
    popover.close();
    const wanted = name.replace(/\s+/g, ' ').trim();
    const next = wanted === (tab.title || '').replace(/\s+/g, ' ').trim() ? '' : wanted; // its page's own title: no name of its own
    if (next !== before) nameTab(url, next, before, entry.key).catch((error) => toast(translate('actionFailed'), error));
  };
  popover.addEventListener('click', (event) => event.stopPropagation());
  popover.addEventListener('keydown', (event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); popover.close(); } });
  reset.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) keep(''); });
  popover.addEventListener('submit', (event) => { event.preventDefault(); if (pointerAllowed()) keep(input.value); });
  elements.app.append(popover);
  dropFrom(popover, anchor.getBoundingClientRect(), { alignLeft: !isRtl() }); // (under the title, from its start)
  setTimeout(() => { if (popover.isConnected) document.addEventListener('mousedown', outside, true); }, 0);
  input.focus({ preventScroll: true });
  input.select();
}
// Give the page at `url` its name (`name`; '' gives it back its own title), say so, with Undo (back to `before`).
async function nameTab(url, name, before, keepKey) {
  state.titles = await setTitle(url, name);
  if (state.done) return;
  refresh({ keepKey }); // (by name, the cards may change places)
  toast(name ? translate('renamedTab', { name }) : translate('renameRemoved'), null, { label: translate('undo'), run: async () => { state.titles = await setTitle(url, before); if (!state.done) refresh(); } });
}

// ---- big preview: Ctrl+click a card to see its screenshot large in the middle of the screen.
// The × in its corner, Esc, or a click on the dark area around it closes it; Enter opens that tab.
let bigEntry = null;
function openBig(entry) {
  if (entry && entry.kind === 'group') return openBigGroup(entry); // a tile: its tabs' pictures
  closePops();
  closeBig();
  hideTip();
  bigEntry = entry;
  const url = entry.url || (entry.tab ? urlOf(entry.tab) : entry.item.url);
  const pageTitle = entry.tab ? entry.tab.title : entry.item.title;
  const named = ['tab', 'closed', 'snoozed', 'star', 'member'].includes(entry.kind) && !(entry.item && entry.item.kind === 'window') ? customTitle(url) : ''; // (a page of the history or a bookmark: its own title)
  const title = named || pageTitle || hostOf(url) || translate('untitled');
  const back = makeElement('div', 'big-backdrop', null, 'big-preview');
  back.setAttribute('role', 'dialog');
  back.setAttribute('aria-modal', 'true');
  back.setAttribute('aria-label', translate('bigTitle', { title }));
  const box = makeElement('div', 'big-box', null, 'big-preview-box');
  const head = makeElement('div', 'big-head', null, 'big-preview-header');
  const faviconImage = makeElement('img', 'favicon', null, 'big-preview-favicon');
  faviconImage.src = favicon(url);
  faviconImage.alt = '';
  const titleElement = makeElement('span', 'title', title, 'big-preview-title');
  if (named && pageTitle) titleElement.title = pageTitle; // (the page's own title, as on its card)
  head.append(faviconImage, titleElement, makeElement('span', 'host', siteOf(url), 'big-preview-host'));
  const x = makeElement('button', 'big-close', null, 'big-preview-close');
  x.type = 'button';
  x.append(svgOf(ICON.close));
  x.title = translate('bigClose') + ' (Esc)';
  x.setAttribute('aria-label', translate('bigClose'));
  x.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) closeBig(); });
  let shot;
  if (!isLite() && entry.preview && entry.preview.img) {
    // The card's small copy at once, then the sharp copy of the same capture as soon as it is read.
    shot = makeElement('img', 'big-shot', null, 'big-preview-image');
    shot.src = entry.preview.img;
    shot.alt = translate('bigTitle', { title });
    getSharpPreview(url).then((preview) => {
      if (!preview || !shot.isConnected) return;
      const sharp = new Image();
      sharp.onload = () => { if (shot.isConnected) shot.src = preview.img; };
      sharp.src = preview.img;
    }).catch(() => {});
  } else {
    shot = makeElement('div', 'big-none', null, 'big-preview-none');
    const image = makeElement('img', '', null, 'big-preview-none-favicon');
    image.src = favicon(url);
    image.alt = '';
    shot.append(image, makeElement('span', '', translate('noPreview'), 'big-preview-none-label'));
    // a page of the history or a bookmark: where it is, when, how often (nothing to capture there)
    if (entry.info) { const information = makeElement('div', 'big-information', null, 'big-preview-information'); for (const line of entry.info) information.append(makeElement('span', '', line, 'big-preview-information-line')); shot.append(information); }
  }
  box.append(head, x, shot);
  box.addEventListener('click', (event) => event.stopPropagation());
  back.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) closeBig(); });
  back.append(box);
  elements.app.append(back);
  updateInert();
  x.focus({ preventScroll: true });
}
function closeBig() {
  const open = document.querySelectorAll('.big-backdrop');
  open.forEach((node) => node.remove());
  if (open.length) updateInert();
  if (bigEntry) { // the focus back where it was: the history, or the search box
    const was = bigEntry;
    bigEntry = null;
    (was.kind === 'history' && state.historyView && historyOpen() ? state.historyView.find : was.kind === 'bmk' && state.bookmarksView && bookmarksOpen() ? state.bookmarksView.find : elements.search).focus({ preventScroll: true });
  }
}

// While a dialog, Settings, the archive, a big preview or the command palette is open, the rest of the switcher is
// inert: Tab, clicks and screen readers stay in it. Not the toast (its Undo works over the archive), the live
// regions, or a select's list (a menu: Settings opens them over itself).
const topLayer = () => document.querySelector('#app > .big-backdrop') || (!elements.modal.hidden && elements.modal) || (drawerOpen() && elements.drawerBack) || document.querySelector('#app > .backup-view') || document.querySelector('#app > .settings-back')
  || document.querySelector('#app > .bookmarks-view') || document.querySelector('#app > .history') || document.querySelector('#app > .archive-dialog') || (state.palette && elements.palette) || null;
function updateInert() {
  const top = topLayer();
  for (const child of elements.app.children) child.toggleAttribute('inert', !!top && child !== top && child !== elements.toast && !child.classList.contains('live') && !child.classList.contains('menu') && !child.classList.contains('popover'));
  if (top) endJump(); // (the jump letters are for the cards: anything opened over them ends them)
}

// Tab moves through the controls of the top layer (a big preview, a dialog, a menu (its innermost open submenu), Settings, a
// card like a note, the archive, else the whole switcher) and wraps around at its ends: past the last one Chrome would move
// the focus out of the page, and losing the focus closes the switcher.
const TABBABLE = 'button, input, select, textarea, a[href], [tabindex]';
function tabbables(root) {
  return [...root.querySelectorAll(TABBABLE)].filter((element) => element.tabIndex >= 0 && !element.disabled && !element.closest('[hidden], [inert]') && (!element.checkVisibility || element.checkVisibility()));
}
function focusLayer() {
  return document.querySelector('#app > .big-backdrop') || (!elements.modal.hidden && elements.modal) || (drawerOpen() && elements.drawerBack) || [...document.querySelectorAll('#app > .menu')].pop() || document.querySelector('#app > .backup-view')
    || document.querySelector('#app > .settings-back') || document.querySelector('#app > .popover') || (state.palette && elements.palette) || document.querySelector('#app > .bookmarks-view') || document.querySelector('#app > .history') || document.querySelector('#app > .archive-dialog') || elements.app;
}
function keepFocusIn(event) {
  const root = focusLayer();
  const list = tabbables(root);
  const i = list.indexOf(document.activeElement);
  const next = !list.length ? null
    : !root.contains(document.activeElement) ? list[0] // the focus is outside the layer: into it
    : event.shiftKey && i === 0 ? list[list.length - 1]
    : !event.shiftKey && i === list.length - 1 ? list[0]
    : undefined; // in the middle: Chrome's own Tab
  if (next !== undefined) event.preventDefault();
  if (next) next.focus();
}

// Close the open menu or card (a note card saves itself as it closes; the ⓘ card gives the focus back to ⓘ).
function closePops() { document.querySelectorAll('.popover, .menu').forEach((x) => (x.close ? x.close() : x.remove())); }
// ...before a key that acts on the switcher itself (Alt+Shift+digit over Alt+A's menu): the focus back in the search box.
function closePopsFirst() {
  if (!document.querySelector('.popover, .menu')) return;
  closePops();
  elements.search.focus({ preventScroll: true });
}

// A menu or a small card opens at what opened it (`r`, its trigger's box), as a dropdown does: just below it, dropping
// down, its start edge on the trigger's start (`alignLeft`: a select, the pointer) or its end edge on the trigger's end
// (a button near the right). When it doesn't fit below and there is more room above, it opens just above instead,
// dropping up (.up, switcher.css: the reveal runs from that edge). `fit`: taller than the room on its side, it scrolls
// inside rather than run off the screen. Always inside the window, 8 px from its edges.
function dropFrom(node, bounds, { alignLeft = false, gap = 4, fit = false } = {}) {
  node.classList.remove('up');
  node.style.maxHeight = '';
  const width = node.offsetWidth, windowHeight = window.innerHeight;
  node.style.left = Math.max(8, Math.min(window.innerWidth - width - 8, alignLeft ? bounds.left : bounds.right - width)) + 'px';
  const below = windowHeight - bounds.bottom - gap - 8, above = bounds.top - gap - 8;
  let height = node.offsetHeight;
  const up = height > below && above > below;
  const room = Math.max(0, up ? above : below);
  if (fit && height > room) { node.style.maxHeight = room + 'px'; height = room; }
  node.style.top = (up ? Math.max(8, bounds.top - gap - height) : Math.max(8, Math.min(bounds.bottom + gap, windowHeight - 8 - height))) + 'px';
  node.classList.toggle('up', up);
}

// A menu next to what opened it (a card's ⋯, a right-click, a select's list...): `items`, each
//   { label, run, icon?, dot?, danger?, error?, on?, checked?, disabled?, key?, hint?, submenu? }, or null for a line between
// groups, or { prompt, note? }: a question (and a sentence under it) above the items that answer it (a delete that asks first).
// `icon`: a name in ICON before the label (`dot`: a colour's dot there instead: a workspace's, a group's); `error`: what the
// note says when `run` fails; `on`: a choice of a select's list (true: the current one, ticked); `checked`: one of several
// that are each on or off (a tick at its end while on; a press turns it over: what `run` does); `key`: a digit that picks it
// while the menu is open; `hint`: the shortcut that does the same without the menu, written as aria-keyshortcuts writes it
// ('Alt+S', 'Control+Space', 'Delete': keyHint), shown at its end; `submenu`: () => its own items (or a promise of them),
// shown in a menu beside it (a chevron at its end says so) instead of `run`.
// options: { keepPops } leaves an open card open; { width, alignLeft } for a select's list; { at: {x, y} } opens it at that
// point (a right-click) instead of at the anchor; { back } gets the focus when it closes (by default `anchor`, or the search
// box for a card or its buttons, which take no focus), unless the item chosen moves it on; { onClose } runs however it closes.
// Keys: ↑/↓ (around), Home/End, Enter or Space presses; → opens a submenu and ← leaves it (the other way round right to left);
// Esc closes a submenu or the menu; a letter goes to the next item starting with it (more letters typed quickly: a word,
// which an arrow key ends); an item's digit picks it. The mouse: resting on an item opens its submenu
// (SUBMENU_DELAY_MILLISECONDS), so does a click; with another item's submenu open, the pointer may only be crossing items
// on its way into it: they wait longer (SUBMENU_SWITCH_MILLISECONDS), and again while it keeps heading there (aimingAt). A
// press outside the menu and its submenus closes them all.
const SUBMENU_DELAY_MILLISECONDS = 150;
const SUBMENU_SWITCH_MILLISECONDS = 300;
const SUBMENU_AIM_SLACK = 40; // px: aiming this far above or below an open submenu still counts as heading into it
const TYPE_AHEAD_MILLISECONDS = 700; // letters typed within this of each other make one word to look for
const MENU_INSET = 7; // a menu's padding and border (switcher.css .menu): its first item is this far below its top
function menu(anchor, items, options = {}) {
  // Its button again while it is open: just close it (a toggle).
  const open = [...document.querySelectorAll('.menu')].find((x) => x.anchor === anchor);
  if (options.keepPops) document.querySelectorAll('.menu').forEach((x) => x.close()); else closePops();
  if (open && !options.at) return; // (a right-click again opens it anew, at the pointer)
  const back = options.back || (anchor.closest('.card') ? elements.search : anchor);
  // A press outside it and its submenus closes them; on its own button the click that follows does (above), or it would
  // reopen at once.
  const outside = (event) => { if (!menuChain(root).some((panel) => panel.contains(event.target)) && !anchor.contains(event.target)) root.close(); };
  const close = (refocus = false) => {
    if (!root.isConnected) return;
    closeSubmenu(root);
    root.remove();
    document.removeEventListener('mousedown', outside, true);
    if (options.onClose) options.onClose();
    if (refocus && back.isConnected) back.focus({ preventScroll: true });
  };
  const root = menuPanel(items, close);
  root.anchor = anchor;
  root.close = close;
  elements.app.append(root);
  if (options.width) root.style.width = options.width + 'px';
  // At the pointer (a right-click): from that point, rightwards. Otherwise from its trigger, dropping down.
  if (options.at) dropFrom(root, { left: options.at.x, right: options.at.x, top: options.at.y, bottom: options.at.y }, { alignLeft: true, gap: 2, fit: true });
  else dropFrom(root, anchor.getBoundingClientRect(), { alignLeft: !!options.alignLeft, fit: true });
  setTimeout(() => { if (root.isConnected) document.addEventListener('mousedown', outside, true); }, 0);
  focusMenu(root);
}
// A menu and the submenus open from it, outermost first.
const menuChain = (panel) => (panel ? [panel, ...menuChain(panel.submenu)] : []);
const focusMenu = (panel) => { const item = panel.querySelector('.menu-item.on') || panel.querySelector('.menu-item'); if (item) item.focus({ preventScroll: true }); };
// One menu's box: the menu itself, or a submenu (`opener`: the item it opens from). `close(refocus)` closes the whole menu.
function menuPanel(items, close, opener = null) {
  const panel = makeElement('div', opener ? 'menu submenu' : 'menu', null, opener ? 'submenu' : 'menu');
  panel.setAttribute('role', 'menu');
  panel.submenu = null; // its open submenu
  panel.opener = opener;
  if (opener) {
    panel.setAttribute('aria-label', opener.querySelector('.menu-item-label').textContent);
    panel.close = () => close(); // (closePops: the whole menu)
  }
  const itemOf = new Map();
  let hoverTimer = 0, typed = '', typedAt = 0, pointer = null; // pointer: where it last moved over this menu ({ x, y })
  const openFrom = (button, focus) => openSubmenu(panel, button, itemOf.get(button), close, focus);
  panel.addEventListener('mousemove', (event) => { pointer = { x: event.clientX, y: event.clientY }; });
  for (const item of items) {
    if (!item) { panel.append(makeElement('hr', '', null, 'menu-separator')); continue; }
    if (item.prompt) { panel.append(menuPrompt(item)); panel.setAttribute('aria-label', item.prompt); continue; }
    const button = menuItem(item);
    itemOf.set(button, item);
    button.addEventListener('click', async (event) => {
      event.stopPropagation();
      if (!pointerAllowed() || item.disabled) return;
      if (item.submenu) return openFrom(button, true);
      close(true);
      try { await item.run(); } catch (error) { toast(item.error || translate('actionFailed'), error); }
    });
    // Resting on an item a moment opens its submenu, or closes the one open beside another item: not while the pointer is
    // still heading into that one (from where it was as it came onto this item, or at the last look).
    button.addEventListener('mouseenter', () => {
      clearTimeout(hoverTimer);
      if (panel.submenu ? panel.submenu.opener === button : !item.submenu) return;
      let from = pointer;
      const settle = () => {
        if (!button.isConnected) return;
        if (panel.submenu && aimingAt(panel.submenu, from, pointer)) { from = pointer; hoverTimer = setTimeout(settle, SUBMENU_DELAY_MILLISECONDS); return; }
        if (item.submenu && !item.disabled) openFrom(button, false); else closeSubmenu(panel);
      };
      hoverTimer = setTimeout(settle, panel.submenu ? SUBMENU_SWITCH_MILLISECONDS : SUBMENU_DELAY_MILLISECONDS);
    });
    button.addEventListener('mouseleave', () => clearTimeout(hoverTimer));
    panel.append(button);
  }
  panel.addEventListener('click', (event) => event.stopPropagation());
  panel.addEventListener('keydown', (event) => {
    const buttons = [...panel.querySelectorAll('.menu-item')];
    const i = buttons.indexOf(document.activeElement), key = event.key;
    const plain = !event.altKey && !event.ctrlKey && !event.metaKey;
    if (key.startsWith('Arrow') || key === 'Home' || key === 'End') typed = ''; // (moved on: the next letter starts a new word)
    if (key === 'ArrowDown' || key === 'ArrowUp') { event.preventDefault(); buttons[(i + (key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length].focus(); }
    else if (key === 'Home' || key === 'End') { event.preventDefault(); buttons[key === 'Home' ? 0 : buttons.length - 1].focus(); }
    else if ((key === 'ArrowRight' || key === 'ArrowLeft') && !event.ctrlKey && !event.metaKey && !event.shiftKey) { // (Alt too: still held from Alt+A; the browser's Alt+← mustn't go back a page)
      event.preventDefault();
      const item = itemOf.get(buttons[i]);
      if (ahead(key) > 0) { if (item && item.submenu && !item.disabled) openFrom(buttons[i], true); }
      else if (opener) closeSubmenu(opener.closest('.menu')); // (back to its item)
    }
    else if (key === 'Escape') {
      event.preventDefault();
      if (panel.submenu) closeSubmenu(panel); // one level per press
      else if (opener) closeSubmenu(opener.closest('.menu'));
      else close(true);
    }
    else if (/^Digit[1-9]$/.test(event.code) && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.defaultPrevented && buttons.some((x) => x.dataset.key === event.code.slice(5))) { // (with Alt too: still held from Alt+A; not Alt+Shift+digit, which switches workspaces)
      event.preventDefault();
      if (!event.repeat) buttons.find((x) => x.dataset.key === event.code.slice(5)).click();
    }
    else if (plain && key.length === 1 && (key !== ' ' || (typed && Date.now() - typedAt < TYPE_AHEAD_MILLISECONDS))) { // (a space inside a word, else Space presses)
      event.preventDefault();
      typed = Date.now() - typedAt < TYPE_AHEAD_MILLISECONDS ? typed + key : key;
      typedAt = Date.now();
      const word = foldLabel(typed);
      // The same letter again: the next item with it; a word: the first from here that starts with it.
      const again = [...word].every((letter) => letter === word[0]);
      const wanted = again ? word[0] : word, from = again ? i + 1 : Math.max(i, 0);
      for (let step = 0; step < buttons.length; step++) {
        const button = buttons[(from + step) % buttons.length];
        if (foldLabel(button.querySelector('.menu-item-label').textContent).startsWith(wanted)) { button.focus(); break; }
      }
    }
  });
  return panel;
}
// A label as type-ahead compares it: lower case, without accents, from its first letter or digit (not a workspace's emoji).
const foldLabel = (text) => text.toLocaleLowerCase(uiLang()).normalize('NFD').replace(/\p{M}/gu, '').replace(/^[^\p{L}\p{N}]+/u, '');
// One item of a menu (see menu()): its icon or dot, its label, then at its end its digit, its shortcut or its chevron.
function menuItem(item) {
  const iconed = !!(item.icon || item.dot);
  const button = makeElement('button', 'menu-item' + (item.danger ? ' danger' : '') + (item.on ? ' on' : '') + (item.checked ? ' checked' : '') + (iconed ? ' iconed' : ''), null, 'menu-item');
  button.type = 'button';
  button.setAttribute('role', item.on !== undefined ? 'menuitemradio' : item.checked !== undefined ? 'menuitemcheckbox' : 'menuitem');
  if (iconed) {
    const slot = makeElement('span', 'menu-item-icon', null, 'menu-item-icon');
    if (item.icon) slot.append(svgOf(ICON[item.icon]));
    else { const dot = makeElement('span', 'group-dot', null, 'menu-item-dot'); dot.dataset.groupColor = item.dot; slot.append(dot); }
    button.append(slot);
  }
  button.append(makeElement('span', 'menu-item-label', item.label, 'menu-item-label')); // (it takes the row's width)
  // Said as shortcuts, not as part of its name: its digit, its key.
  const shortcuts = [];
  if (item.key) {
    button.dataset.key = item.key;
    shortcuts.push(item.key);
    const digit = makeElement('kbd', 'menu-item-key', item.key, 'menu-item-key');
    digit.setAttribute('aria-hidden', 'true');
    button.append(digit);
  }
  if (item.hint) {
    const { text, aria } = keyHint(item.hint);
    shortcuts.push(aria);
    const hint = makeElement('kbd', 'menu-item-hint', text, 'menu-item-hint');
    hint.setAttribute('aria-hidden', 'true');
    button.append(hint);
  }
  if (shortcuts.length) button.setAttribute('aria-keyshortcuts', shortcuts.join(' '));
  if (item.submenu) {
    button.setAttribute('aria-haspopup', 'menu');
    button.setAttribute('aria-expanded', 'false');
    const chevron = makeElement('span', 'menu-item-chevron', null, 'menu-item-chevron');
    chevron.append(svgOf(ICON.chevron));
    button.append(chevron);
  }
  if (item.disabled) { button.setAttribute('aria-disabled', 'true'); button.classList.add('disabled'); }
  if (item.on !== undefined) { button.setAttribute('aria-checked', String(!!item.on)); if (item.on) button.append(svgOf(ICON.check)); }
  if (item.checked !== undefined) {
    button.setAttribute('aria-checked', String(!!item.checked));
    const tick = makeElement('span', 'menu-item-check', null, 'menu-item-check'); // (an empty place while off: the labels stay in line)
    if (item.checked) tick.append(svgOf(ICON.check));
    button.append(tick);
  }
  return button;
}
// A question at the top of a menu (`prompt`), what to know before answering it under it (`note`).
function menuPrompt({ prompt, note }) {
  const box = makeElement('div', 'menu-prompt', null, 'menu-prompt');
  box.append(makeElement('p', 'menu-prompt-text', prompt, 'menu-prompt-text'));
  if (note) box.append(makeElement('p', 'menu-prompt-note', note, 'menu-prompt-note'));
  return box;
}
// A shortcut as a menu item shows it, from the way aria-keyshortcuts writes it ('Alt+S', 'Alt+Shift+Home', 'Control+Space',
// 'Delete', 'F2'): `text` on screen (a Mac's symbols there: ⌥S, ⌥⇧Home, ⌘Space, ⌘⌫) and `aria` for screen readers (on a Mac
// Control is ⌘ here, and Delete is ⌘⌫, as the keys are taken).
function keyHint(combo) {
  const keys = !IS_MAC ? combo.split('+') : combo === 'Delete' ? ['Meta', 'Backspace'] : combo.split('+').map((key) => (key === 'Control' ? 'Meta' : key));
  const names = IS_MAC ? { Meta: '⌘', Alt: '⌥', Shift: '⇧', Backspace: '⌫' } : { Control: 'Ctrl', Delete: 'Del' };
  return { text: keys.map((key) => names[key] || key).join(IS_MAC ? '' : '+'), aria: keys.join('+') };
}
// Open the submenu of `opener` (an item of `panel`; `item`, what it was made from), beside it, closing any other open from
// `panel`; `focus`: on its first item (the keyboard, a click), else the focus stays (the pointer resting on it). Items that
// come later (a promise: the windows, read) show once read, unless another submenu was asked for meanwhile.
async function openSubmenu(panel, opener, item, close, focus) {
  if (panel.submenu && panel.submenu.opener === opener) { if (focus) focusMenu(panel.submenu); return; }
  closeSubmenu(panel);
  let items;
  try {
    items = item.submenu();
    if (items && typeof items.then === 'function') {
      panel.opening = opener;
      items = await items;
      if (panel.opening !== opener || !opener.isConnected) return;
    }
  } catch (error) { return toast(item.error || translate('actionFailed'), error); }
  panel.opening = null;
  if (!items || !items.some(Boolean)) return;
  const submenu = menuPanel(items, close, opener);
  panel.submenu = submenu;
  opener.setAttribute('aria-expanded', 'true');
  elements.app.append(submenu);
  placeSubmenu(submenu, opener);
  if (focus) focusMenu(submenu);
}
// Close the submenu open from `panel` (and its own), and one about to open; the focus, when it was in it, back on its item.
function closeSubmenu(panel) {
  panel.opening = null;
  const submenu = panel.submenu;
  if (!submenu) return;
  closeSubmenu(submenu);
  const focused = submenu.contains(document.activeElement);
  submenu.remove();
  panel.submenu = null;
  submenu.opener.setAttribute('aria-expanded', 'false');
  if (focused && submenu.opener.isConnected) submenu.opener.focus({ preventScroll: true });
}
// Is the pointer, moved from `from` to `to` ({ x, y }), heading into `submenu`: inside the triangle between where it was and
// the submenu's nearer edge (SUBMENU_AIM_SLACK longer at both ends), so it only crosses other items on its way there? Not
// when it hasn't moved: resting, it means the item it is on.
function aimingAt(submenu, from, to) {
  if (!from || !to || (from.x === to.x && from.y === to.y)) return false;
  const box = submenu.getBoundingClientRect();
  const edge = from.x <= box.left ? box.left : from.x >= box.right ? box.right : null; // (beside the menu, after or before it)
  if (edge === null) return false;
  const top = { x: edge, y: box.top - SUBMENU_AIM_SLACK }, bottom = { x: edge, y: box.bottom + SUBMENU_AIM_SLACK };
  const side = (start, end) => (end.x - start.x) * (to.y - start.y) - (end.y - start.y) * (to.x - start.x); // (which side of start → end `to` is on)
  const sides = [side(from, top), side(top, bottom), side(bottom, from)];
  return !(sides.some((value) => value < 0) && sides.some((value) => value > 0));
}
// A submenu goes beside its menu, its first item level with the item it opens from: after it the way the text runs (on the
// right, right to left on the left), else before it, whichever side has the room; moved up as far as it must to stay on screen.
function placeSubmenu(submenu, opener) {
  const item = opener.getBoundingClientRect(), parent = opener.closest('.menu').getBoundingClientRect();
  const { width, height } = submenu.getBoundingClientRect(), margin = 8, overlap = 2; // (as drawn: offsetHeight rounds, and a fraction more ran off the screen)
  const after = isRtl() ? parent.left - width + overlap : parent.right - overlap;
  const before = isRtl() ? parent.right - overlap : parent.left - width + overlap;
  const fits = (left) => left >= margin && left + width <= window.innerWidth - margin;
  const left = fits(after) ? after : fits(before) ? before : Math.max(margin, Math.min(window.innerWidth - width - margin, after));
  submenu.style.left = left + 'px';
  submenu.style.top = Math.max(margin, Math.min(item.top - MENU_INSET, window.innerHeight - margin - height)) + 'px';
}

// A themed stand-in for a <select> (Chrome draws a select's list itself, unstyleable): a button showing
// the choice that opens a menu of the options, the current one ticked in the accent colour. The real
// <select> stays, hidden, and still gets the value and the change event, so everything else is unchanged.
function fancySelect(select, { inPop = false } = {}) {
  if (select._fancy) return select._fancy;
  select.classList.add('fancy-select-native');
  select.tabIndex = -1;
  select.setAttribute('aria-hidden', 'true');
  const button = makeElement('button', 'fancy-select', null, 'select-' + (select.dataset.testid || 'button'));
  button.type = 'button';
  button.setAttribute('aria-haspopup', 'menu');
  button.setAttribute('aria-expanded', 'false');
  const label = makeElement('span', 'fancy-select-label', null, 'select-label');
  const chevron = makeElement('span', 'fancy-select-chevron', null, 'select-chevron');
  chevron.append(svgOf(ICON.chevron));
  button.append(label, chevron);
  const sync = () => {
    label.textContent = (select.options[select.selectedIndex] || {}).textContent || '';
    button.setAttribute('aria-label', (select.getAttribute('aria-label') || '') + ': ' + label.textContent);
  };
  const open = () => {
    menu(button, [...select.options].map((option) => ({
      label: option.textContent, on: option.value === select.value, disabled: option.disabled,
      run: () => { if (select.value !== option.value) { select.value = option.value; select.dispatchEvent(new Event('change')); } sync(); if (button.isConnected) button.focus({ preventScroll: true }); },
    })), { keepPops: inPop, alignLeft: true, width: Math.max(button.offsetWidth, 190), onClose: () => button.setAttribute('aria-expanded', 'false') });
    button.setAttribute('aria-expanded', String([...document.querySelectorAll('.menu')].some((x) => x.anchor === button)));
  };
  button.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) open(); });
  button.addEventListener('keydown', (event) => { if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); open(); } });
  select.after(button);
  sync();
  select._fancy = { sync, button };
  return select._fancy;
}

// ---------------------------------------------------------------- the command palette
// Alt+R from any page (background.js: the 'open-palette' command), or inside Windowful tabs '>' as the
// first character in the search box, or Ctrl+K (⌘K). A panel at the top centre (html.palette-open: the rest is
// dimmed and inert) with one box and one list, mixing a quick answer (utils/quick.js: sums, conversions,
// colours, time zones, dates), actions (Chrome's and Windowful tabs', matched like the search: searchScore on
// their titles and keywords, in this language and in English) and the very results the search dropdown shows
// for the same text (dropdownRows / dropdownRowElement). ↑/↓ move, Enter runs, Shift+Enter runs and stays in the palette, Esc
// goes back to the switcher (or closes Windowful tabs when the palette was opened straight from the shortcut).
//
// What an action does afterwards (`after`): 'close' gives the page back (it acts on the page or Chrome: reload,
// zoom, media...), 'switcher' shows the switcher (its result, and the Undo of closing tabs, are there), 'stay'
// keeps the palette (copying: the note says it worked). `ui`: it opens something of Windowful tabs' (Settings, the
// archive...), so the palette goes first. A failure keeps the palette, with a note saying so.
const PALETTE_SOURCES = {
  chrome: { icon: 'globe', label: 'paletteSourceChrome' },
  tab: { icon: 'tab', label: 'paletteSourceTab' },
  tabazing: { icon: 'bolt', label: 'paletteSourceTabazing' },
  quick: { icon: 'calculator', label: 'paletteSourceQuick' },
  web: { icon: 'globe', label: 'paletteSourceWeb' },
};
const PALETTE_TYPED_MAX = 8; // actions shown while typing (the search results and the quick answer come with them)
const PALETTE_USEFUL = ['new-tab', 'new-window', 'incognito', 'reopen', 'dupes', 'settings']; // first with nothing typed
// Chrome's own zoom steps (its menu's − and +).
const ZOOMS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];
let sourceTabInformation = null; // the tab Windowful tabs was opened over, read when the palette opens before the tabs are
const sourceTab = () => state.tabs.find((x) => x.id === CONTEXT.sourceTab) || sourceTabInformation;
const sourceEntry = (tab) => state.entries.find((entry) => entry.kind === 'tab' && entry.tab.id === tab.id) || { kind: 'tab', key: 't' + tab.id, tab };
const tabName = (tab) => tabTitle(tab) || siteOf(urlOf(tab)) || translate('untitled');
const isWeb = (tab) => /^(https?|file):/i.test(urlOf(tab));
// Tabs not looked at for a week (Chrome's tab.lastAccessed), that can sleep: "Sleep tabs not used for a week".
const staleTabs = () => state.tabs.filter((x) => !x.active && !x.discarded && x.lastAccessed > 0 && Date.now() - x.lastAccessed >= 7 * DAY_MILLISECONDS && !state.toSleep.has(x.id));
const otherTabs = () => state.tabs.filter((x) => x.windowId === CONTEXT.sourceWindow && x.id !== CONTEXT.sourceTab && !x.pinned);
const chromePage = (url) => () => openPage(url);
// The browser's own pages, [Chrome's, Firefox's]. Firefox lets no extension open any of its own (about:preferences,
// about:addons... are "illegal" addresses for one): its palette offers only what works there. The shortcuts have a
// dialog of their own (openShortcutSettings), History and Bookmarks open Windowful tabs' views (paletteViewInstead).
const BROWSER_PAGES = {
  settings: ['chrome://settings', null],
  extension: ['chrome://extensions/?id=' + chrome.runtime.id, null],
  extensions: ['chrome://extensions', null],
  shortcuts: ['chrome://extensions/shortcuts', 'about:addons'],
  history: ['chrome://history', null],
  downloads: ['chrome://downloads', null],
  bookmarks: ['chrome://bookmarks', null],
  clearData: ['chrome://settings/clearBrowserData', null],
  passwords: ['chrome://password-manager/passwords', null],
};
const browserPage = (name) => BROWSER_PAGES[name][IS_FIREFOX ? 1 : 0];
// A palette action that opens one of them, its address as its second line; offered only where the browser lets it.
const pageAction = (name, action) => ({ group: 'chrome', after: 'close', subtitle: () => browserPage(name), run: chromePage(browserPage(name)), when: () => !!browserPage(name), ...action });
const paletteViewInstead = (name, open) => (browserPage(name) ? {} : { subtitle: () => 'Windowful tabs', run: open, after: 'switcher', opensView: true, when: () => true });
// Where the extension shortcuts are changed: Chrome's page; Firefox's dialog for them (about:addons, where it has none).
function openShortcutSettings() {
  if (IS_FIREFOX && chrome.commands && typeof chrome.commands.openShortcutSettings === 'function') { chrome.commands.openShortcutSettings().catch(() => {}); return finish('switch'); }
  return openUrl(browserPage('shortcuts'));
}
const isFullscreen = () => CONTEXT.sourceState === 'fullscreen'; // the window Windowful tabs was opened from, as it opened

// Every action. `title` and `kw` (words it is also found by) are messages; `when`: offered only then;
// `sub`: a second line (which tab, which page). Each one calls the function its button or menu item calls.
// `remembered: false`: not kept among the recently run ones (an action about one window lasts one browser session).
const PALETTE_ACTIONS = [
  // Chrome
  { id: 'new-tab', group: 'chrome', icon: 'plus', after: 'close', title: () => translate('newTab'), keywords: () => translate('paletteKeywordsNewTab'), run: () => openNewTab({ group: state.inGroup }) }, // (in the group view: into it, as the header's)
  { id: 'new-window', group: 'chrome', icon: 'window', after: 'close', title: () => translate('paletteNewWindow'), keywords: () => translate('paletteKeywordsNewWindow'),
    run: async () => { await chrome.windows.create({ focused: true }); finish('switch'); } },
  { id: 'incognito', group: 'chrome', icon: 'incognito', after: 'close', title: () => translate('paletteIncognito'), keywords: () => translate('paletteKeywordsIncognito'), error: () => translate('paletteErrorIncognito'),
    run: async () => { await chrome.windows.create({ incognito: true, focused: true }); finish('switch'); } },
  { id: 'reopen', group: 'chrome', icon: 'history', after: 'close', title: () => translate('paletteReopen'), keywords: () => translate('paletteKeywordsReopen'), error: () => translate('paletteErrorReopen'),
    run: async () => {
      if (CONTEXT.mode === 'window') await chrome.windows.update(CONTEXT.sourceWindow, { focused: true }).catch(() => {});
      await chrome.sessions.restore(); // the most recently closed tab or window, with its history
      finish('restore');
    } },
  pageAction('settings', { id: 'chrome-settings', icon: 'gear', title: () => translate('paletteChromeSettings'), keywords: () => translate('paletteKeywordsChromeSettings') }),
  pageAction('extension', { id: 'ext-page', icon: 'puzzle', title: () => translate('paletteExtensionPage'), keywords: () => translate('paletteKeywordsExtensionPage') }),
  pageAction('extensions', { id: 'extensions', icon: 'puzzle', title: () => translate('paletteExtensions'), keywords: () => translate('paletteKeywordsExtensions') }),
  pageAction('shortcuts', { id: 'chrome-shortcuts', icon: 'keyboard', title: () => translate('paletteChromeShortcuts'), keywords: () => translate('paletteKeywordsChromeShortcuts'), run: openShortcutSettings, ...(IS_FIREFOX ? { subtitle: () => 'about:addons' } : {}) }),
  pageAction('history', { id: 'history', icon: 'visited', title: () => translate('paletteHistory'), keywords: () => translate('paletteKeywordsHistory'), ...paletteViewInstead('history', () => openHistory()) }),
  pageAction('downloads', { id: 'downloads', icon: 'download', title: () => translate('paletteDownloads'), keywords: () => translate('paletteKeywordsDownloads') }),
  pageAction('bookmarks', { id: 'bookmarks', icon: 'bookmark', title: () => translate('paletteBookmarks'), keywords: () => translate('paletteKeywordsBookmarks'), ...paletteViewInstead('bookmarks', () => openBookmarks()) }),
  pageAction('clearData', { id: 'clear-data', icon: 'eraser', title: () => translate('paletteClearData'), keywords: () => translate('paletteKeywordsClearData') }),
  pageAction('passwords', { id: 'passwords', icon: 'key', title: () => translate('palettePasswords'), keywords: () => translate('paletteKeywordsPasswords') }),
  // The tab Windowful tabs was opened over
  { id: 'reload', group: 'tab', icon: 'reload', after: 'close', tab: true, title: () => translate('reloadThis'), keywords: () => translate('paletteKeywordsReload'), error: () => translate('errorReload'), run: (tab) => reloadTab(tab) },
  { id: 'duplicate', group: 'tab', icon: 'duplicate', after: 'switcher', tab: true, title: () => translate('duplicateThis'), keywords: () => translate('paletteKeywordsDuplicate'), error: () => translate('errorDuplicate'), run: (tab) => duplicateTab(tab) },
  { id: 'pin', group: 'tab', icon: 'pin', after: 'switcher', tab: true, title: () => translate(sourceTab().pinned ? 'unpinThis' : 'pinThis'), keywords: () => translate('paletteKeywordsPin'), error: () => translate('errorPin'), run: (tab) => togglePin(tab) },
  { id: 'mute', group: 'tab', icon: 'muted', after: 'switcher', tab: true, title: () => translate(isMuted(sourceTab()) ? 'unmuteThis' : 'muteThis'), keywords: () => translate('paletteKeywordsMute'), error: () => translate('errorMute'),
    run: async (tab) => { const mute = !isMuted(tab); await toggleMute(tab); toast(translate(mute ? 'mutedCount' : 'unmutedCount', { count: 1 })); } },
  { id: 'close-tab', group: 'tab', icon: 'close', after: 'switcher', tab: true, title: () => translate('closeTab'), keywords: () => translate('paletteKeywordsCloseTab'), error: () => translate('errorClose'), run: (tab) => closeTab(sourceEntry(tab)) },
  { id: 'close-others', group: 'tab', icon: 'close', after: 'switcher', tab: true, when: () => otherTabs().length > 0, title: () => translate('paletteCloseOthers'), keywords: () => translate('paletteKeywordsCloseOthers'),
    subtitle: () => translate('tabs', { count: otherTabs().length }), error: () => translate('errorClose'), run: () => closeMany(otherTabs()) },
  { id: 'move-window', group: 'tab', icon: 'window', after: 'switcher', tab: true, title: () => translate('paletteMoveWindow'), keywords: () => translate('paletteKeywordsMoveWindow'), error: () => translate('errorMove'), run: (tab) => moveToNewWindow([tab]) },
  { id: 'zoom-in', group: 'tab', icon: 'zoomIn', after: 'close', tab: true, title: () => translate('paletteZoomIn'), keywords: () => translate('paletteKeywordsZoom'), error: () => translate('paletteErrorZoom'), run: (tab) => zoomTab(tab, 1) },
  { id: 'zoom-out', group: 'tab', icon: 'zoomOut', after: 'close', tab: true, title: () => translate('paletteZoomOut'), keywords: () => translate('paletteKeywordsZoom'), error: () => translate('paletteErrorZoom'), run: (tab) => zoomTab(tab, -1) },
  { id: 'zoom-reset', group: 'tab', icon: 'zoom', after: 'close', tab: true, title: () => translate('paletteZoomReset'), keywords: () => translate('paletteKeywordsZoom'), error: () => translate('paletteErrorZoom'), run: (tab) => zoomTab(tab, 0) },
  { id: 'fullscreen', group: 'tab', icon: 'expand', after: 'close', tab: true, title: () => translate(isFullscreen() ? 'paletteFullscreenOff' : 'paletteFullscreenOn'), keywords: () => translate('paletteKeywordsFullscreen'), error: () => translate('paletteErrorFullscreen'), run: toggleFullscreen },
  { id: 'copy-link', group: 'tab', icon: 'link', after: 'stay', tab: true, title: () => translate('copyLink'), keywords: () => translate('paletteKeywordsCopyLink'), error: () => translate('copyFailed'), run: (tab) => copyLinks([tab], 'plain') },
  { id: 'copy-md', group: 'tab', icon: 'markdown', after: 'stay', tab: true, title: () => translate('paletteCopyMarkdown'), keywords: () => translate('paletteKeywordsCopyMarkdown'), error: () => translate('copyFailed'), run: (tab) => copyLinks([tab], 'markdown') },
  { id: 'bookmark', group: 'tab', icon: 'bookmark', opensView: true, tab: true, when: () => isWeb(sourceTab()), title: () => translate('paletteBookmarkThis'), keywords: () => translate('paletteKeywordsBookmark'), error: () => translate('paletteErrorBookmark'), run: (tab) => bookmarkDialog([pageOf(tab)]) },
  // Windowful tabs
  { id: 'dupes', group: 'tabazing', icon: 'duplicate', after: 'switcher', when: () => state.inGroup === null && duplicates().length > 0, title: () => translate('paletteDuplicates'), keywords: () => translate('paletteKeywordsDuplicates'), subtitle: () => translate('duplicatesButton', { count: duplicates().length }), error: () => translate('errorClose'), run: () => closeDuplicates() },
  { id: 'merge', group: 'tabazing', icon: 'merge', after: 'switcher', when: () => state.otherWindows.length > 0, title: () => translate('mergeAll'), keywords: () => translate('paletteKeywordsMerge'), subtitle: () => translate('mergeCount', { count: state.otherWindows.length }), error: () => translate('errorMerge'), run: () => mergeWindows(state.otherWindows) },
  // The tab strip and this window: close the tabs beside this one, sort the window's tabs or group them by site, copy their
  // links, name the window (the others: "Go to window: …", windowActions).
  { id: 'close-right', group: 'tab', icon: 'close', after: 'switcher', tab: true, when: () => tabsBeside(sourceTab(), 'right').length > 0, title: () => translate('paletteCloseRight'), keywords: () => translate('paletteKeywordsCloseSide'),
    subtitle: () => translate('tabs', { count: tabsBeside(sourceTab(), 'right').length }), error: () => translate('errorClose'), run: (tab) => closeBeside(tab, 'right') },
  { id: 'close-left', group: 'tab', icon: 'close', after: 'switcher', tab: true, when: () => tabsBeside(sourceTab(), 'left').length > 0, title: () => translate('paletteCloseLeft'), keywords: () => translate('paletteKeywordsCloseSide'),
    subtitle: () => translate('tabs', { count: tabsBeside(sourceTab(), 'left').length }), error: () => translate('errorClose'), run: (tab) => closeBeside(tab, 'left') },
  ...[{ by: 'site', label: 'paletteSortTabsSite', icon: 'globe' }, { by: 'title', label: 'paletteSortTabsTitle', icon: 'sort' }, { by: 'recent', label: 'paletteSortTabsRecent', icon: 'clock' }].map((sort) => ({
    id: 'sort-tabs-' + sort.by, group: 'tabazing', icon: sort.icon, after: 'switcher', when: () => state.tabs.filter((x) => x.windowId === CONTEXT.sourceWindow && !x.pinned).length > 1,
    title: () => translate(sort.label), keywords: () => translate('paletteKeywordsSortTabs'), error: () => translate('errorMove'), run: () => sortWindowTabs(CONTEXT.sourceWindow, sort.by) })),
  { id: 'group-sites', group: 'tabazing', icon: 'plus', after: 'switcher', when: () => !!chrome.tabs.group && !!chrome.tabGroups && sourceClusters().length > 0, title: () => translate('groupSites'), keywords: () => translate('paletteKeywordsGroupSites'),
    subtitle: () => sourceClusters().map((cluster) => cluster.name).join(', '), error: () => translate('actionFailed'), run: () => groupWindowSites(CONTEXT.sourceWindow) },
  { id: 'copy-window-links', group: 'tabazing', icon: 'link', after: 'stay', title: () => translate('paletteCopyWindowLinks'), keywords: () => translate('paletteKeywordsCopyWindow'), error: () => translate('copyFailed'), run: () => copyWindowLinks(CONTEXT.sourceWindow, 'plain') },
  { id: 'copy-window-markdown', group: 'tabazing', icon: 'markdown', after: 'stay', title: () => translate('paletteCopyWindowMarkdown'), keywords: () => translate('paletteKeywordsCopyWindow'), error: () => translate('copyFailed'), run: () => copyWindowLinks(CONTEXT.sourceWindow, 'markdown') },
  { id: 'copy-all-links', group: 'tabazing', icon: 'link', after: 'stay', when: () => state.otherWindows.length > 0, title: () => translate('paletteCopyAllLinks'), keywords: () => translate('paletteKeywordsCopyWindow'),
    subtitle: () => translate('windowsCount', { count: state.otherWindows.length + 1 }), error: () => translate('copyFailed'), run: () => copyAllLinks() },
  { id: 'rename-window', group: 'tabazing', icon: 'brush', opensView: true, title: () => translate('paletteRenameWindow'), keywords: () => translate('paletteKeywordsWindow'),
    subtitle: () => windowLabel(CONTEXT.sourceWindow), run: () => windowNameEditor(CONTEXT.sourceWindow, windowRow(CONTEXT.sourceWindow)) },
  { id: 'close-site', group: 'tab', icon: 'close', after: 'switcher', tab: true, when: () => siteTabs(sourceTab()).length > 1, title: () => translate('siteClose', { count: siteTabs(sourceTab()).length, site: siteScope(urlOf(sourceTab())).name }), keywords: () => translate('paletteKeywordsSite'), error: () => translate('errorClose'), run: (tab) => closeMany(siteTabs(tab)) },
  { id: 'group-site', group: 'tab', icon: 'plus', after: 'switcher', tab: true, when: () => !!chrome.tabs.group && siteTabs(sourceTab()).length > 1, title: () => translate('siteGroup', { count: siteTabs(sourceTab()).length, site: siteScope(urlOf(sourceTab())).name }), keywords: () => translate('paletteKeywordsSite'), error: () => translate('actionFailed'), run: (tab) => groupSite(tab) },
  { id: 'related', group: 'tab', icon: 'goto', opensView: true, tab: true, title: () => translate('relatedShow'), keywords: () => translate('paletteKeywordsRelated'), shortcut: () => 'Alt+L', run: (tab) => showRelated(sourceEntry(tab)) },
  { id: 'close-old', group: 'tabazing', icon: 'close', after: 'switcher', when: () => oldTabs().length > 0, title: () => translate('paletteCloseOld'), keywords: () => translate('paletteKeywordsTidy'), subtitle: () => translate('tabs', { count: oldTabs().length }), error: () => translate('errorClose'), run: () => closeMany(oldTabs()) },
  { id: 'archive-old', group: 'tabazing', icon: 'archive', after: 'switcher', when: () => !!chrome.bookmarks && oldTabs().some((x) => isWorthReopening(urlOf(x))), title: () => translate('paletteArchiveOld'), keywords: () => translate('paletteKeywordsTidy'), subtitle: () => translate('tabs', { count: oldTabs().filter((x) => isWorthReopening(urlOf(x))).length }), error: () => translate('errorArchive'), run: () => archiveTabs(oldTabs()) },
  { id: 'sleep-old', group: 'tabazing', icon: 'moon', after: 'switcher', when: () => staleTabs().length > 0, title: () => translate('paletteSleepOld'), keywords: () => translate('paletteKeywordsSleepOld'), subtitle: () => translate('tabs', { count: staleTabs().length }), error: () => translate('errorSleep'), run: () => sleepTabs(staleTabs()) },
  { id: 'snooze', group: 'tabazing', icon: 'clock', opensView: true, tab: true, when: () => isWorthReopening(urlOf(sourceTab())), title: () => translate('paletteSnooze'), keywords: () => translate('paletteKeywordsSnooze'), error: () => translate('errorSnooze'),
    run: (tab) => { const i = state.entries.findIndex((entry) => entry.kind === 'tab' && entry.tab.id === tab.id); snoozeMenu([tab], (i >= 0 && cardAt(i)) || elements.search); } },
  { id: 'archive', group: 'tabazing', icon: 'archive', after: 'switcher', tab: true, when: () => isWorthReopening(urlOf(sourceTab())), title: () => translate('paletteArchive'), keywords: () => translate('paletteKeywordsArchive'), error: () => translate('errorArchive'), run: (tab) => archiveTabs([tab]) },
  { id: 'leave-group', group: 'tabazing', icon: 'back', after: 'switcher', when: () => state.inGroup !== null, title: () => translate('paletteLeaveGroup'), keywords: () => translate('paletteKeywordsLeaveGroup'),
    subtitle: () => groupName(state.groups.get(state.inGroup)), run: () => leaveGroup() },
  { id: 'open-group', group: 'tabazing', icon: 'goto', opensView: true, when: () => preference('showGroups') && !!sourceGroup() && state.inGroup !== sourceGroup().id, title: () => translate('paletteOpenGroup'), keywords: () => translate('paletteKeywordsGroup'),
    subtitle: () => groupName(sourceGroup()), run: () => enterGroup(sourceGroup().id) },
  { id: 'group-tab', group: 'tab', icon: 'plus', opensView: true, tab: true, title: () => translate('paletteAddToGroup'), keywords: () => translate('paletteKeywordsGroup'), run: (tab) => groupMenu([tab], elements.search) },
  { id: 'ungroup-tab', group: 'tab', icon: 'tab', after: 'switcher', tab: true, when: () => !!sourceGroup(), title: () => translate('paletteRemoveFromGroup'), keywords: () => translate('paletteKeywordsGroup'), error: () => translate('actionFailed'), run: (tab) => ungroupTabs([tab]) },
  { id: 'ungroup-group', group: 'tabazing', icon: 'tab', after: 'switcher', when: () => !!sourceGroup(), title: () => translate('paletteUngroup'), keywords: () => translate('paletteKeywordsGroup'),
    subtitle: () => groupName(sourceGroup()), error: () => translate('actionFailed'), run: () => ungroup(groupEntry(sourceGroup())) },
  { id: 'close-group', group: 'tabazing', icon: 'close', after: 'switcher', when: () => !!sourceGroup(), title: () => translate('paletteCloseGroup'), keywords: () => translate('paletteKeywordsGroup'),
    subtitle: () => groupName(sourceGroup()), error: () => translate('errorClose'), run: () => closeMany(groupEntry(sourceGroup()).tabs) },
  { id: 'open-archive', group: 'tabazing', icon: 'archive', opensView: true, title: () => translate('paletteOpenArchive'), keywords: () => translate('paletteKeywordsOpenArchive'), error: () => translate('errorArchiveOpen'), run: () => openArchive() },
  { id: 'open-history', group: 'tabazing', icon: 'history', opensView: true, when: () => !!chrome.history, title: () => translate('paletteOpenHistory'), keywords: () => translate('paletteKeywordsOpenHistory'), shortcut: () => (IS_MAC ? 'Control+Y' : 'Control+H'), error: () => translate('actionFailed'), run: () => openHistory() },
  { id: 'open-bookmarks', group: 'tabazing', icon: 'bookmark', opensView: true, when: () => !!chrome.bookmarks, title: () => translate('paletteOpenBookmarks'), keywords: () => translate('paletteKeywordsOpenBookmarks'), shortcut: () => (IS_MAC ? 'Control+Alt+B' : 'Control+Shift+O'), error: () => translate('bookmarksViewError'), run: () => openBookmarks() },
  { id: 'open-highlights', group: 'tabazing', icon: 'highlight', opensView: true, title: () => translate('paletteOpenHighlights'), keywords: () => translate('paletteKeywordsOpenHighlights'), error: () => translate('actionFailed'), run: () => openHighlights() },
  { id: 'settings', group: 'tabazing', icon: 'gear', opensView: true, title: () => translate('paletteSettings'), keywords: () => translate('paletteKeywordsSettings'), run: () => openSettings(elements.menuButton) },
  { id: 'keys', group: 'tabazing', icon: 'keyboard', opensView: true, title: () => translate('keysTitle'), keywords: () => translate('paletteKeywordsKeys'), run: () => openShortcuts() },
  { id: 'whats-new', group: 'tabazing', icon: 'sparkle', opensView: true, title: () => translate('whatsNewMenu'), keywords: () => translate('paletteKeywordsWhatsNew'), subtitle: () => translate('whatsNewVersion', { version: VERSION }), run: () => showWhatsNew() },
  { id: 'theme-dark', group: 'tabazing', icon: 'moon', after: 'switcher', when: () => preference('theme') !== 'dark', title: () => translate('paletteThemeDark'), keywords: () => translate('paletteKeywordsTheme'), run: () => setTheme('dark') },
  { id: 'theme-light', group: 'tabazing', icon: 'sun', after: 'switcher', when: () => preference('theme') !== 'light', title: () => translate('paletteThemeLight'), keywords: () => translate('paletteKeywordsTheme'), run: () => setTheme('light') },
  { id: 'theme-system', group: 'tabazing', icon: 'sun', after: 'switcher', when: () => preference('theme') !== 'system', title: () => translate('paletteThemeSystem'), keywords: () => translate('paletteKeywordsTheme'), run: () => setTheme('system') },
  ...[['midnight', 'settingsThemeMidnight'], ['ocean', 'settingsThemeOcean'], ['forest', 'settingsThemeForest'], ['paper', 'settingsThemePaper'], ['contrast', 'settingsThemeContrast']].map(([theme, label]) => ({
    id: 'theme-' + theme, group: 'tabazing', icon: theme === 'paper' ? 'sun' : 'moon', after: 'switcher', when: () => preference('theme') !== theme,
    title: () => translate('paletteThemeNamed', { name: translate(label) }), keywords: () => translate('paletteKeywordsTheme'), run: () => setTheme(theme) })),
  { id: 'sort-recent', group: 'tabazing', icon: 'sort', after: 'switcher', when: () => state.sort !== 'recent', title: () => translate('paletteSortRecent'), keywords: () => translate('paletteKeywordsSort'), run: () => setSort('recent') },
  { id: 'sort-order', group: 'tabazing', icon: 'sort', after: 'switcher', when: () => state.sort !== 'order', title: () => translate('paletteSortOrder'), keywords: () => translate('paletteKeywordsSort'), run: () => setSort('order') },
  { id: 'sort-name', group: 'tabazing', icon: 'sort', after: 'switcher', when: () => state.sort !== 'name', title: () => translate('paletteSortName'), keywords: () => translate('paletteKeywordsSort'), run: () => setSort('name') },
  { id: 'sort-site', group: 'tabazing', icon: 'sort', after: 'switcher', when: () => state.sort !== 'site', title: () => translate('paletteSortSite'), keywords: () => translate('paletteKeywordsSort'), run: () => setSort('site') },
  { id: 'capture-all', group: 'tabazing', icon: 'camera', after: 'switcher', when: () => state.hostAllowed && missingPreviews().length > 0, title: () => translate('paletteCaptureAll'), keywords: () => translate('paletteKeywordsCapture'),
    subtitle: () => translate('tabs', { count: missingPreviews().length }), error: () => translate('errorCapture'), run: () => captureAll() },
  { id: 'tour', group: 'tabazing', icon: 'bolt', opensView: true, title: () => translate('settingsTour'), keywords: () => translate('paletteKeywordsTour'), run: () => tourStep(0) },
  { id: 'jump', group: 'tabazing', icon: 'jump', opensView: true, title: () => translate('paletteJump'), keywords: () => translate('paletteKeywordsJump'), shortcut: () => 'Alt+J', run: () => startJump() },
  { id: 'open-downloader', group: 'tab', icon: 'download', opensView: true, tab: true, title: () => translate('paletteOpenDownloader'), keywords: () => translate('paletteKeywordsDownloader'), error: () => translate('actionFailed'), run: () => openDownloads() },
  { id: 'open-links', group: 'tabazing', icon: 'link', opensView: true, title: () => translate('paletteOpenLinks'), keywords: () => translate('paletteKeywordsOpenLinks'), run: () => openLinksDialog() },
  { id: 'sleep-others', group: 'tab', icon: 'moon', after: 'switcher', tab: true, title: () => translate('sleepOthers'), keywords: () => translate('paletteKeywordsSleepOthers'), error: () => translate('errorSleep'), run: (tab) => sleepOthers(tab) },
  { id: 'mute-others', group: 'tab', icon: 'muted', after: 'switcher', tab: true, title: () => translate('muteOthers'), keywords: () => translate('paletteKeywordsMuteOthers'), error: () => translate('errorMute'), run: (tab) => muteOthers(tab) },
  { id: 'media-toggle', group: 'tabazing', icon: 'play', after: 'close', when: () => !!currentMedia(), title: () => translate(currentMedia().playing ? 'paletteMediaPause' : 'paletteMediaPlay'), keywords: () => translate('paletteKeywordsMedia'),
    subtitle: () => [currentMedia().title, currentMedia().site].filter(Boolean).join(' · '), error: () => translate('mediaFailed'), run: () => paletteMedia('toggle') },
  { id: 'media-next', group: 'tabazing', icon: 'next', after: 'close', when: () => !!currentMedia() && currentMedia().canNext, title: () => translate('paletteMediaNext'), keywords: () => translate('paletteKeywordsMedia'),
    subtitle: () => currentMedia().title, error: () => translate('mediaFailed'), run: () => paletteMedia('nexttrack') },
  { id: 'media-prev', group: 'tabazing', icon: 'previous', after: 'close', when: () => !!currentMedia() && currentMedia().canPrevious, title: () => translate('paletteMediaPrevious'), keywords: () => translate('paletteKeywordsMedia'),
    subtitle: () => currentMedia().title, error: () => translate('mediaFailed'), run: () => paletteMedia('previoustrack') },
];
const PALETTE_BY_ID = new Map(PALETTE_ACTIONS.map((action) => [action.id, action]));
// ---- where it looks: everything, or one kind of thing (the chips under the box, or a sign typed first: "@" tabs, "?" what
// it can do). Bookmarks and history only while the search looks through them (Settings -> Search).
const PALETTE_PREFIXES = { '>': 'actions', '@': 'tabs', '*': 'bookmarks', '^': 'history', '=': 'calculator', '?': 'help' };
const PALETTE_SCOPE_SOURCES = { tabs: 'tabs', bookmarks: 'bookmarks', history: 'history' }; // (the search's filters: dropdownRows)
const PALETTE_PAGE = 8; // rows PgUp / PgDn move
const PALETTE_TABS_MAX = 50; // open tabs "@" lists with nothing typed
const paletteScopeAvailable = (scope) => (scope === 'bookmarks' ? !!chrome.bookmarks && preference('searchBookmarks') : scope === 'history' ? !!chrome.history && preference('searchHistory') : true);
// What was typed, read: where to look, the words (without the sign), and whether a sign chose the place.
function paletteQuery(text = elements.paletteInput.value) {
  const value = String(text || '').trimStart();
  const signed = PALETTE_PREFIXES[value[0]];
  if (signed && paletteScopeAvailable(signed)) return { scope: signed, typed: value.slice(1).trim(), prefixed: true };
  const chosen = state.palette ? state.palette.scope : preference('paletteScope');
  return { scope: paletteScopeAvailable(chosen) ? chosen : 'all', typed: value.trim(), prefixed: false };
}
// "yt cats" searches YouTube for cats (Settings -> Command palette -> Web search keywords), as browsers' keywords do.
const WEB_KEYWORDS = [
  ['g', 'Google', 'https://www.google.com/search?q='], ['ddg', 'DuckDuckGo', 'https://duckduckgo.com/?q='], ['yt', 'YouTube', 'https://www.youtube.com/results?search_query='],
  ['w', 'Wikipedia', () => 'https://' + uiLang().split('-')[0] + '.wikipedia.org/w/index.php?search='], ['gh', 'GitHub', 'https://github.com/search?q='],
  ['maps', 'Google Maps', 'https://www.google.com/maps/search/'], ['so', 'Stack Overflow', 'https://stackoverflow.com/search?q='], ['r', 'Reddit', 'https://www.reddit.com/search/?q='],
].map(([keyword, engine, address]) => ({ keyword, engine, address }));
function paletteWebItem(typed) {
  if (!preference('paletteWebKeywords')) return null;
  const match = /^(\S+)\s+(\S.*)$/.exec(typed);
  const site = match && WEB_KEYWORDS.find((x) => x.keyword === match[1].toLowerCase());
  if (!site) return null;
  const address = typeof site.address === 'function' ? site.address() : site.address;
  return { kind: 'web', key: 'web:' + site.keyword, engine: site.engine, terms: match[2], url: address + encodeURIComponent(match[2]) };
}

// The actions that can run now: one about the current tab needs that tab (it may still be loading).
const paletteAllActions = () => [...PALETTE_ACTIONS, ...workspaceActions(), ...windowActions()];
const paletteActions = () => paletteAllActions().filter((action) => (!action.tab || !!sourceTab()) && (!action.when || action.when()));
// An action's name even where it can't run (its title may read the current tab).
const paletteActionName = (action) => { try { return action.title(); } catch { return action.id; } };
// What an action is found by: its title and keywords in the interface language, and in English (so "new tab"
// finds it in every language). The words are scored like the search (searchScore, remembered per field).
function inEnglish(callback) {
  const currentLocale = getLocale();
  if (currentLocale === 'en') return callback();
  setLocale('en');
  try { return callback(); } finally { setLocale(currentLocale); }
}
function actionFields(action) {
  const [title, keywords] = [action.title(), action.keywords()];
  return [title, keywords, ...inEnglish(() => [action.title(), action.keywords()])];
}

// ---- shortcuts inside the palette: the ones you give actions (its row's menu; kept in prefs.paletteKeys, as aria-keyshortcuts
// writes them: 'Control+Shift+D') and the switcher's own for the same thing (Alt+L, Alt+J...), which work here too.
// Kept for something else, so never given: the browser's and the text box's (Ctrl+C...), the switcher's (Alt+Q, Alt+1-9).
const PALETTE_RESERVED = new Set([...[...'KCVXAZYWTNQRLFP'].map((letter) => 'Control+' + letter), ...[...'ZNTW'].map((letter) => 'Control+Shift+' + letter),
  'Control+F4', 'Alt+F4', ...[...'123456789'].map((digit) => 'Alt+' + digit), ...[...'QWER'].map((letter) => 'Alt+' + letter)]);
// A key press as such a shortcut ('' for one that can't be: no letter, digit or F1-F12). By the key's place (event.code),
// so it is the same in every keyboard layout; ⌘ is Control on a Mac.
function eventCombo(event) {
  const code = event.code || '';
  const key = /^Key[A-Z]$/.test(code) ? code.slice(3) : /^Digit[0-9]$/.test(code) ? code.slice(5) : /^F([1-9]|1[0-2])$/.test(code) ? code : '';
  return key ? [(event.ctrlKey || event.metaKey) && 'Control', event.altKey && 'Alt', event.shiftKey && 'Shift', key].filter(Boolean).join('+') : '';
}
function paletteCombos(action) {
  const own = preference('paletteKeys')[action.id];
  return [...new Set([own, action.shortcut ? action.shortcut() : ''].filter(Boolean))];
}
// The action a shortcut runs (yours first), or null.
function paletteComboOwner(combo) {
  const keys = preference('paletteKeys');
  const all = paletteAllActions();
  const own = Object.keys(keys).find((id) => keys[id] === combo);
  return (own && all.find((action) => action.id === own)) || all.find((action) => action.shortcut && action.shortcut() === combo) || null;
}

// ---- what it lists
const paletteQuickItem = (result) => (result.kind === 'currency' || result.kind === 'weather' ? lookupItem(result) : { kind: 'quick', result });
// With nothing typed: your pinned actions, the most useful ones, the recently run ones, then all the rest (under headings:
// this tab's, the browser's, Windowful tabs'; else in one list, "Pinned" and "Recent" tags on theirs).
function paletteStartItems(availableActions) {
  const byId = new Map(availableActions.map((action) => [action.id, action]));
  const listed = new Set();
  const take = (ids, section) => ids.map((id) => byId.get(id)).filter((action) => action && !listed.has(action.id)).map((action) => { listed.add(action.id); return { kind: 'action', action, section }; });
  const first = [...take(preference('palettePinned'), 'pinned'), ...take(PALETTE_USEFUL, 'suggested'), ...(preference('paletteShowRecent') ? take(state.paletteRecent, 'recent') : [])];
  const rest = availableActions.filter((action) => !listed.has(action.id)).map((action) => ({ kind: 'action', action, section: action.group }));
  if (preference('paletteGrouping')) {
    const order = ['tab', 'chrome', 'tabazing'];
    return [...first, ...rest.sort((x, y) => order.indexOf(x.section) - order.indexOf(y.section))];
  }
  return [...first, ...rest].map((item) => ({ ...item, section: null, tag: item.section === 'pinned' || item.section === 'recent' ? item.section : null }));
}
// "?": the signs, the web keywords and the palette's keys; a sign's or a keyword's row puts it in the box.
function paletteHelpItems() {
  const help = (section, keys, title, fill) => ({ kind: 'help', section, key: 'help:' + section + ':' + keys.join(' '), keys, title, fill });
  return [
    ...Object.entries(PALETTE_PREFIXES).filter(([, scope]) => paletteScopeAvailable(scope)).map(([sign, scope]) => help('prefixes', [sign], translate('paletteScopeName', { scope }), scope === 'help' ? null : sign)),
    ...(preference('paletteWebKeywords') ? WEB_KEYWORDS.map((site) => help('web', [site.keyword], translate('paletteWebHelp', { engine: site.engine }), site.keyword + ' ')) : []),
    ...paletteShortcutRows().filter(([, what]) => what !== translate('keyPalettePrefixes')).map(([keys, what]) => help('keys', keys, what, null)), // (the signs are listed above)
  ];
}
// Every row the palette shows for what is typed, best first. Everywhere: a web keyword's search, the quick answer, then
// actions and search results by score (an action first when they score the same), then "Open …" / "Search Google for …"
// as the dropdown has them. In one place: only that. `{ note, hint }`: a line that says what to type there.
function paletteItems(text = elements.paletteInput.value) {
  const { scope, typed } = paletteQuery(text);
  const query = typed.toLowerCase();
  if (scope === 'help') return paletteHelpItems();
  if (scope === 'calculator') {
    const result = typed && quick(typed, { lang: uiLang() });
    return result ? [paletteQuickItem(result)] : typed ? [] : [{ note: translate('paletteTypeToSearch', { scope }), hint: true }];
  }
  if (PALETTE_SCOPE_SOURCES[scope]) {
    if (typed) return dropdownRows(typed, { source: PALETTE_SCOPE_SOURCES[scope] });
    if (scope !== 'tabs') return [{ note: translate('paletteTypeToSearch', { scope }), hint: true }];
    return state.entries.filter((entry) => entry.kind === 'tab').slice(0, PALETTE_TABS_MAX).map((entry) => ({ kind: 'tab', entry, key: entry.key, score: 1 }));
  }
  const availableActions = paletteActions();
  if (!query) return paletteStartItems(availableActions);
  const actions = availableActions.map((action) => ({ kind: 'action', action, score: searchScore(query, ...actionFields(action)) })).filter((x) => x.score > 0).sort((x, y) => y.score - x.score);
  if (scope === 'actions') return actions;
  const out = [];
  const web = paletteWebItem(typed);
  if (web) out.push(web);
  const result = quick(typed, { lang: uiLang() });
  if (result) out.push(paletteQuickItem(result));
  const rows = dropdownRows(typed);
  const scored = rows.filter((row) => row.kind && row.score > 0);
  const rest = rows.filter((row) => !(row.kind && row.score > 0)); // "Open …", "Search Google for …", and notes
  out.push(...[...actions.slice(0, PALETTE_TYPED_MAX), ...scored].sort((x, y) => y.score - x.score || (x.kind === 'action' ? 0 : 1) - (y.kind === 'action' ? 0 : 1)), ...rest);
  return out;
}

const PALETTE_ICON = (name, testid) => { const icon = makeElement('span', 'palette-icon', null, testid); icon.append(svgOf(ICON[name])); return icon; };
const paletteOption = (className, testid, on, id) => {
  const row = makeElement('div', 'dropdown-row palette-row' + (className ? ' ' + className : '') + (on ? ' on' : ''), null, testid);
  row.id = id;
  row.setAttribute('role', 'option');
  row.setAttribute('aria-selected', String(on));
  return row;
};
// An action's row: its icon, title (a "Pinned" or "Recent" tag), where it acts (the source icon), and which tab or page.
function paletteActionRow(item, query, on, id) {
  const action = item.action;
  const row = paletteOption('palette-action', 'palette-row-action', on, id);
  row.dataset.action = action.id;
  const tag = item.tag && makeElement('span', 'dropdown-tag', translate('paletteSectionName', { section: item.tag }), 'palette-' + item.tag + '-tag');
  const textColumn = makeElement('span', 'dropdown-text', null, 'dropdown-text');
  textColumn.append(dropdownTitleRow(action.title(), PALETTE_SOURCES[action.group], query, 'palette-source-' + action.group, tag));
  const subtitle = action.subtitle ? action.subtitle() : action.tab ? tabName(sourceTab()) : '';
  if (subtitle) textColumn.append(highlightSpan('dropdown-subtitle', subtitle, query));
  row.append(PALETTE_ICON(action.icon, 'palette-action-icon'), textColumn);
  return row;
}
// A web keyword's search: "Search YouTube for “cats”", the address below.
function paletteWebRow(item, on, id) {
  const row = paletteOption('', 'palette-row-web', on, id);
  const textColumn = makeElement('span', 'dropdown-text', null, 'dropdown-text');
  textColumn.append(dropdownTitleRow(translate('paletteWebSearch', { engine: item.engine, terms: item.terms }), PALETTE_SOURCES.web, '', 'palette-source-web'), makeElement('span', 'dropdown-subtitle', item.url, 'palette-web-address'));
  row.append(PALETTE_ICON('globe', 'palette-web-icon'), textColumn);
  return row;
}
// A line of "?": its keys, what they do. Only a sign's or a keyword's can be chosen (it goes in the box).
function paletteHelpRow(item, on, id) {
  const row = paletteOption('palette-help', 'palette-row-help', on, id);
  if (!item.fill) row.setAttribute('aria-disabled', 'true');
  const keys = makeElement('span', 'palette-help-keys', null, 'palette-help-keys');
  item.keys.forEach((key) => keys.append(makeElement('kbd', '', key, 'palette-help-key')));
  row.append(keys, makeElement('span', 'dropdown-title palette-help-title', item.title, 'palette-help-title'));
  return row;
}
// A quick answer: the result big (a colour's swatch beside it), what it is and the whole expression below,
// and a button that copies the whole expression (the keyboard has Shift+Enter for that).
function paletteQuickRow(result, on, id) {
  const row = makeElement('div', 'dropdown-row palette-row palette-quick' + (on ? ' on' : ''), null, 'palette-row-quick');
  row.id = id;
  row.setAttribute('role', 'option');
  row.setAttribute('aria-selected', String(on));
  let icon;
  if (result.swatch) { icon = makeElement('span', 'palette-icon palette-swatch', null, 'palette-swatch'); icon.style.background = result.swatch; }
  else icon = PALETTE_ICON('calculator', 'palette-quick-icon');
  const value = result.kind === 'days' ? translate('paletteDays', { count: result.count }) : result.value;
  const caption = result.caption ? result.caption : result.kind === 'calculation' ? translate('paletteQuickCalculation') : result.kind === 'unit' ? translate('paletteQuickUnit') : result.kind === 'base' ? translate('paletteQuickBase')
    : result.kind === 'color' ? translate('paletteQuickColor') : result.kind === 'time' ? translate('paletteQuickTime', { place: result.place }) : translate('paletteQuickDate');
  const textColumn = makeElement('span', 'dropdown-text', null, 'dropdown-text');
  const big = makeElement('span', 'dropdown-title palette-value', value, 'palette-quick-value');
  const detail = [caption, result.expression, ...(result.alts || []), result.offset].filter(Boolean).join(' · ');
  textColumn.append(dropdownTitleRow(big, PALETTE_SOURCES.quick, '', 'palette-source-quick'), makeElement('span', 'dropdown-subtitle', detail, 'palette-quick-expr'));
  const copy = makeElement('button', 'palette-copy', null, 'palette-copy-expr');
  copy.type = 'button';
  copy.title = translate('paletteCopyExpression') + ' (Shift+Enter)';
  copy.setAttribute('aria-label', translate('paletteCopyExpression'));
  copy.append(svgOf(ICON.duplicate));
  copy.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) copyQuick(result, true); });
  row.append(icon, textColumn, copy);
  mouseOnly(row); // an option holds no buttons for the keyboard: Shift+Enter does the same
  row.setAttribute('aria-description', translate('paletteCopyHint'));
  return row;
}
// ---- money and the weather: today's exchange rates and the weather now, which the background fetches (utils/lookups.js;
// the only things Windowful tabs reads from the internet). Each is asked once per open (one that failed again on Enter), and
// the palette is drawn again when the answer comes.
const lookups = new Map(); // 'rates' | 'weather:<place>' -> { status: 'loading' | 'done' | 'failed', answer }
const lookupKey = (asked) => (asked.kind === 'weather' ? 'weather:' + asked.place.toLowerCase() : 'rates');
const LOOKUP_SERVICE = { currency: 'open.er-api.com', weather: 'Open-Meteo' };
function lookupFor(asked) {
  const key = lookupKey(asked);
  if (lookups.has(key)) return lookups.get(key);
  const entry = { status: 'loading', answer: null };
  lookups.set(key, entry);
  const message = asked.kind === 'weather' ? { type: MESSAGE.LOOKUP, what: 'weather', place: asked.place, lang: uiLang() } : { type: MESSAGE.LOOKUP, what: 'rates' };
  chrome.runtime.sendMessage(message)
    .then((reply) => { entry.status = reply && reply.ok ? 'done' : 'failed'; entry.answer = reply && reply.ok ? reply.answer : null; }, () => { entry.status = 'failed'; })
    .finally(() => { if (state.palette && !state.done) renderPalette(); });
  return entry;
}
// The palette's row for a money or weather question: its answer, as any quick answer, once it is in; else what is
// happening (being read, failed, no such currency or place).
function lookupItem(asked) {
  const entry = lookupFor(asked);
  if (entry.status !== 'done') return { kind: 'lookup', asked, status: entry.status };
  if (asked.kind === 'currency') {
    const result = convertCurrency(asked, entry.answer.rates, uiLang());
    if (result.kind === 'currency-missing') return { kind: 'lookup', asked, status: 'missing', code: result.code };
    const date = new Intl.DateTimeFormat(uiLang(), { dateStyle: 'medium' }).format(entry.answer.updated);
    return { kind: 'quick', result: { ...result, caption: translate('paletteQuickCurrency', { date }), alts: [result.rate] } };
  }
  const weather = entry.answer;
  if (!weather.found) return { kind: 'lookup', asked, status: 'nowhere' };
  const imperial = weather.units === 'imperial';
  const degrees = (value) => new Intl.NumberFormat(uiLang(), { maximumFractionDigits: 0 }).format(value) + (imperial ? ' °F' : ' °C');
  const value = degrees(weather.temperature) + ' · ' + translate('weatherCondition', { condition: weatherCondition(weather.code) });
  const place = [weather.place, weather.region, weather.country].filter((part, i, parts) => part && parts.indexOf(part) === i).join(', ');
  const alts = [
    Number.isFinite(weather.feelsLike) ? translate('weatherFeels', { temperature: degrees(weather.feelsLike) }) : '',
    Number.isFinite(weather.wind) ? translate('weatherWind', { speed: Math.round(weather.wind) + (imperial ? ' mph' : ' km/h') }) : '',
    Number.isFinite(weather.humidity) ? translate('weatherHumidity', { percent: Math.round(weather.humidity) }) : '',
  ].filter(Boolean);
  const caption = translate('paletteQuickWeather', { place });
  return { kind: 'quick', result: { kind: 'weather', value, caption, alts, copy: [caption, value, ...alts].join(' · ') } }; // (no expression: Shift+Enter copies the same)
}
function paletteLookupRow(item, on, id) {
  const row = makeElement('div', 'dropdown-row palette-row palette-off' + (on ? ' on' : ''), null, 'palette-row-lookup');
  row.id = id;
  row.setAttribute('role', 'option');
  row.setAttribute('aria-selected', String(on));
  row.setAttribute('aria-disabled', String(item.status !== 'failed')); // (a failed one: Enter asks again)
  const weather = item.asked.kind === 'weather';
  const title = item.status === 'loading' ? (weather ? translate('paletteLookupLoadingWeather', { place: item.asked.place }) : translate('paletteLookupLoadingRates'))
    : item.status === 'failed' ? (weather ? translate('paletteLookupFailedWeather') : translate('paletteLookupFailedRates'))
      : item.status === 'missing' ? translate('paletteLookupNoRate', { code: item.code }) : translate('paletteLookupNoPlace', { place: item.asked.place });
  const textColumn = makeElement('span', 'dropdown-text', null, 'dropdown-text');
  textColumn.append(makeElement('span', 'dropdown-title', title, 'palette-lookup-text'), makeElement('span', 'dropdown-subtitle', translate('paletteLookupSource', { service: LOOKUP_SERVICE[item.asked.kind] }), 'palette-lookup-source'));
  row.append(PALETTE_ICON('calculator', 'palette-quick-icon'), textColumn);
  return row;
}

let paletteFrame = 0;
let paletteCountTimer = 0;
function renderPalette() {
  const palette = state.palette;
  if (!palette || state.done) return;
  cancelAnimationFrame(paletteFrame);
  paletteFrame = 0;
  const { typed } = paletteQuery();
  const query = typed.toLowerCase();
  const rows = paletteItems();
  palette.items = rows.filter((item) => item.kind);
  keepHighlight(palette);
  if (palette.highlighted >= palette.items.length) palette.highlighted = 0;
  // Rows of one section go in a group under its heading (the heading names the group for screen readers).
  // The pointer doesn't move the highlight (only the keys do), as in the search's results: a click runs the row.
  const nodes = [];
  let index = -1, section, group = null;
  for (const item of rows) {
    if (!item.kind) { section = undefined; group = null; nodes.push(makeElement('div', 'dropdown-note' + (item.hint ? ' palette-note' : ''), item.note, 'dropdown-notice')); continue; }
    const name = item.section || null;
    if (name !== section) { section = name; group = name ? paletteGroup(name) : null; if (group) nodes.push(group); }
    const row = paletteRow(item, query, typed, ++index);
    if (group) group.append(row); else nodes.push(row);
  }
  if (!palette.items.length && !rows.some((row) => row.hint)) nodes.push(makeElement('p', 'palette-none', translate('paletteNothing'), 'palette-empty'));
  elements.paletteList.replaceChildren(...nodes);
  renderPaletteScopes();
  renderPaletteFoot();
  announcePaletteCount();
  paletteHighlight();
}
const paletteSectionLabel = (section) => (PALETTE_SOURCES[section] && section !== 'quick' && section !== 'web' ? translate(PALETTE_SOURCES[section].label) : translate('paletteSectionName', { section }));
function paletteGroup(section) {
  const group = makeElement('div', 'palette-group', null, 'palette-group');
  group.setAttribute('role', 'group');
  const heading = makeElement('div', 'palette-heading', paletteSectionLabel(section), 'palette-heading');
  heading.id = 'pal-section-' + section;
  heading.setAttribute('aria-hidden', 'true'); // (it names the group: read once, as the group's name)
  group.setAttribute('aria-labelledby', heading.id);
  group.append(heading);
  return group;
}
// One row, whatever it is: its number (Alt+1-9 runs it), and at its end the action's shortcuts and ⋯ (its menu).
function paletteRow(item, query, typed, i) {
  const on = i === state.palette.highlighted, id = 'pal-' + i;
  const row = item.kind === 'action' ? paletteActionRow(item, query, on, id) : item.kind === 'quick' ? paletteQuickRow(item.result, on, id)
    : item.kind === 'lookup' ? paletteLookupRow(item, on, id) : item.kind === 'web' ? paletteWebRow(item, on, id)
      : item.kind === 'help' ? paletteHelpRow(item, on, id) : dropdownRowElement(item, typed, on, id);
  const combos = item.kind === 'action' ? paletteCombos(item.action) : [];
  const shortcuts = [...(i < 9 ? ['Alt+' + (i + 1)] : []), ...combos.map((combo) => keyHint(combo).aria)];
  row.setAttribute('aria-keyshortcuts', shortcuts.join(' '));
  if (!shortcuts.length) row.removeAttribute('aria-keyshortcuts');
  if (preference('paletteNumbers') && i < 9) {
    const number = makeElement('span', 'palette-number', String(i + 1), 'palette-row-number');
    number.setAttribute('aria-hidden', 'true');
    row.prepend(number);
  }
  const end = makeElement('span', 'palette-row-end', null, 'palette-row-end');
  if (preference('paletteHints')) for (const combo of combos) {
    const hint = makeElement('kbd', 'palette-hint', keyHint(combo).text, 'palette-row-hint');
    hint.setAttribute('aria-hidden', 'true');
    end.append(hint);
  }
  if (paletteHasMenu(item)) {
    const more = makeElement('button', 'palette-more', null, 'palette-row-more');
    more.type = 'button';
    more.title = translate('paletteRowMenu');
    more.setAttribute('aria-label', translate('paletteRowMenu'));
    more.setAttribute('aria-haspopup', 'menu');
    more.append(svgOf(ICON.more));
    more.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) paletteRowMenu(item, more); });
    end.append(more);
  }
  if (end.childElementCount) { row.append(end); mouseOnly(end); } // (the keyboard has Shift+F10 for the menu)
  row.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) paletteRun(item, { shift: event.shiftKey }); });
  row.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (!paletteHasMenu(item) || !pointerAllowed()) return;
    paletteMoveTo(i, false);
    paletteRowMenu(item, row, { x: event.clientX, y: event.clientY });
  });
  return row;
}
// The page a search result is about (its link and name to copy), or null.
function paletteRowPage(item) {
  const page = item.kind === 'tab' ? { url: urlOf(item.entry.tab), name: tabName(item.entry.tab) }
    : item.kind === 'mark' ? { url: item.bookmark.url, name: item.bookmark.title }
      : item.kind === 'visit' ? { url: item.visit.url, name: item.visit.title }
        : item.kind === 'archived' ? { url: item.archived.url, name: item.archived.title }
          : item.kind === 'closed' && item.closed.kind !== 'window' ? { url: item.closed.url, name: item.closed.title }
            : item.kind === 'member' ? { url: item.member.url, name: item.member.title }
              : item.kind === 'web' ? { url: item.url, name: translate('paletteWebSearch', { engine: item.engine, terms: item.terms }) }
                : item.kind === 'url' ? { url: item.url, name: item.url } : null;
  return page && page.url ? { url: page.url, name: page.name || siteOf(page.url) } : null;
}
const paletteHasMenu = (item) => item.kind === 'action' || item.kind === 'quick' || !!paletteRowPage(item);
// A row's menu: everything it can do. An action's: run it (and stay), pin it, give it a shortcut, copy its name.
function paletteMenuItems(item) {
  if (item.kind === 'action') {
    const action = item.action;
    const pinned = preference('palettePinned').includes(action.id);
    const own = preference('paletteKeys')[action.id];
    return [
      { label: translate('paletteMenuRun'), icon: 'play', hint: 'Enter', run: () => paletteRun(item) },
      ...(action.opensView ? [] : [{ label: translate('paletteMenuRunStay'), hint: 'Shift+Enter', run: () => paletteRun(item, { shift: true }) }]),
      ...(action.remembered === false ? [] : [null,
        { label: translate(pinned ? 'paletteMenuUnpin' : 'paletteMenuPin'), icon: 'pin', run: () => togglePalettePin(action) },
        { label: translate(own ? 'paletteMenuChangeKey' : 'paletteMenuSetKey'), icon: 'keyboard', run: () => startPaletteRecording(action) },
        ...(own ? [{ label: translate('paletteMenuRemoveKey'), icon: 'close', run: () => removePaletteKey(action) }] : [])]),
      null,
      { label: translate('paletteCopyName'), icon: 'duplicate', run: () => paletteCopy(paletteActionName(action)) },
    ];
  }
  if (item.kind === 'quick') {
    return [
      { label: translate('paletteMenuCopyResult'), icon: 'duplicate', hint: 'Enter', run: () => copyQuick(item.result) },
      ...(item.result.expression ? [{ label: translate('paletteCopyExpression'), hint: 'Shift+Enter', run: () => copyQuick(item.result, true) }] : []),
    ];
  }
  const page = paletteRowPage(item);
  return [
    { label: translate('paletteMenuOpen'), icon: 'globe', hint: 'Enter', run: () => paletteRun(item) },
    null,
    { label: translate('copyLink'), icon: 'link', run: () => paletteCopy(page.url) },
    { label: translate('paletteCopyName'), icon: 'duplicate', run: () => paletteCopy(page.name) },
  ];
}
// ...at its ⋯ (or the row, from the keyboard), or where it was right-clicked (`at`).
function paletteRowMenu(item, anchor, at) {
  if (!state.palette || !paletteHasMenu(item)) return;
  menu(anchor, paletteMenuItems(item), { back: elements.paletteInput, width: 260, ...(at ? { at } : {}) });
}

// ---- the chips: where it looks (a radio group, one Tab stop: ←/→, Home/End choose)
function renderPaletteScopes() {
  const palette = state.palette;
  const container = elements.paletteScopes;
  const scopes = PALETTE_SCOPE_CHOICES.filter(paletteScopeAvailable);
  const shown = paletteQuery().scope;
  if (container.dataset.scopes !== scopes.join(' ')) {
    container.dataset.scopes = scopes.join(' ');
    container.replaceChildren(...scopes.map((scope) => {
      const chip = makeElement('button', 'palette-scope', null, 'palette-scope');
      chip.type = 'button';
      chip.dataset.scope = scope;
      chip.setAttribute('role', 'radio');
      chip.append(makeElement('span', 'palette-scope-label', translate('paletteScopeName', { scope }), 'palette-scope-label'));
      const sign = Object.keys(PALETTE_PREFIXES).find((key) => PALETTE_PREFIXES[key] === scope);
      if (sign) {
        const kbd = makeElement('kbd', 'palette-scope-sign', sign, 'palette-scope-sign');
        kbd.setAttribute('aria-hidden', 'true');
        chip.append(kbd);
        chip.setAttribute('aria-keyshortcuts', sign);
      }
      // (A click with the keyboard comes with no detail: Enter or Space on the chip.)
      chip.addEventListener('click', (event) => { event.stopPropagation(); if (event.detail === 0 || pointerAllowed()) choosePaletteScope(scope, event.detail === 0); });
      return chip;
    }));
  }
  const tabStop = scopes.includes(shown) ? shown : scopes.includes(palette.scope) ? palette.scope : scopes[0];
  for (const chip of container.children) {
    chip.setAttribute('aria-checked', String(chip.dataset.scope === shown));
    chip.classList.toggle('on', chip.dataset.scope === shown);
    chip.tabIndex = chip.dataset.scope === tabStop ? 0 : -1;
  }
}
// Look there: a sign typed for another place goes (the words stay); `focus`: on its chip (it was chosen from the chips).
function choosePaletteScope(scope, focus = false) {
  const palette = state.palette;
  if (!palette || !paletteScopeAvailable(scope)) return;
  palette.scope = scope;
  const { prefixed, typed } = paletteQuery();
  if (prefixed) elements.paletteInput.value = typed;
  palette.highlighted = 0;
  palette.highlightedKey = null;
  startSearch(paletteQuery().typed);
  renderPalette();
  const chip = elements.paletteScopes.querySelector(`[data-scope="${scope}"]`);
  if (focus && chip) chip.focus({ preventScroll: true });
}
// The keys at the bottom (Settings -> Command palette), or, while it waits for a shortcut, what to press.
function renderPaletteFoot() {
  const palette = state.palette;
  const foot = elements.paletteFoot;
  foot.classList.toggle('recording', !!palette.recording);
  if (palette.recording) {
    foot.hidden = false;
    foot.textContent = paletteRecordingText(palette.recording);
    return;
  }
  foot.hidden = !preference('paletteFooter');
  if (foot.hidden) { foot.replaceChildren(); return; }
  const hints = [
    { keys: ['↑', '↓'], label: 'paletteFootMove' },
    { keys: ['Enter'], label: 'paletteFootRun' },
    { keys: [keyHint('Shift+Enter').text], label: 'paletteFootStay' },
    { keys: ['Shift+F10'], label: 'paletteFootMore' },
    { keys: ['?'], label: 'paletteFootHelp' },
    palette.from === 'shortcut' ? { keys: ['Esc'], label: 'paletteFootClose' } : { keys: ['Esc'], label: 'paletteFootBack' }, // (Esc closes Windowful tabs, or goes back to the switcher)
  ];
  foot.replaceChildren(...hints.map(({ keys, label }) => {
    const hint = makeElement('span', 'palette-foot-hint', null, 'palette-foot-hint');
    hint.append(...keys.map((key) => makeElement('kbd', 'palette-foot-key', key, 'palette-foot-key')), makeElement('span', 'palette-foot-label', translate(label), 'palette-foot-label'));
    return hint;
  }));
}
const paletteRecordingText = (action) => translate('paletteKeyRecording', { name: paletteActionName(action), control: IS_MAC ? '⌘' : 'Ctrl', alt: IS_MAC ? '⌥' : 'Alt' });
// How many rows there are, said once typing pauses (the list itself is not announced as it changes).
function announcePaletteCount() {
  clearTimeout(paletteCountTimer);
  paletteCountTimer = setTimeout(() => {
    if (state.palette && !state.palette.recording) elements.paletteStatus.textContent = translate('paletteCount', { count: state.palette.items.length });
  }, 600);
}
// Its look (Settings -> Command palette): theme, place, width, density, icons and second lines.
function applyPaletteLook() {
  const palette = elements.palette;
  palette.dataset.theme = preference('paletteTheme');
  palette.dataset.position = preference('palettePosition');
  palette.dataset.width = preference('paletteWidth');
  palette.dataset.density = preference('paletteDensity');
  palette.classList.toggle('palette-no-icons', !preference('paletteIcons'));
  palette.classList.toggle('palette-no-subtitles', !preference('paletteSubtitles'));
}

// Move the highlight without building the list again; the box points screen readers at it.
function paletteHighlight(scroll = true) {
  const palette = state.palette;
  if (!palette) return;
  const rows = [...elements.paletteList.querySelectorAll('.palette-row, .dropdown-row')];
  rows.forEach((x, index) => { x.classList.toggle('on', index === palette.highlighted); x.setAttribute('aria-selected', String(index === palette.highlighted)); });
  const on = rows[palette.highlighted];
  elements.paletteInput.setAttribute('aria-expanded', String(rows.length > 0));
  if (on) elements.paletteInput.setAttribute('aria-activedescendant', on.id); else elements.paletteInput.removeAttribute('aria-activedescendant');
  if (on && scroll) on.scrollIntoView({ block: 'nearest' });
}
function paletteMove(delta) {
  const count = state.palette.items.length;
  if (count) paletteMoveTo((((state.palette.highlighted + delta) % count) + count) % count);
}
function paletteMoveTo(index, scroll = true) {
  const palette = state.palette;
  if (!palette.items.length) return;
  palette.highlighted = Math.max(0, Math.min(palette.items.length - 1, index));
  palette.highlightedKey = rowKey(palette.items[palette.highlighted]);
  paletteHighlight(scroll);
}

// Open it. `from`: 'shortcut' (Alt+R: Esc then closes Windowful tabs) or 'switcher' (Esc goes back to it);
// `text`: what the box starts with; `saved`: the search box's text, put back on the way out.
function openPalette({ from = 'switcher', text = '', saved = elements.search.value } = {}) {
  if (state.done) return;
  if (state.palette) { elements.paletteInput.focus({ preventScroll: true }); elements.paletteInput.select(); return; }
  closePops();
  closeBig();
  hideTip();
  if (archiveOpen()) closeArchive();
  if (historyOpen()) closeHistory();
  if (bookmarksOpen()) closeBookmarks();
  if (highlightsOpen()) closeHighlights();
  if (backupOpen()) closeBackup();
  if (settingsOpen()) closeSettings();
  closeDrawer(false);
  if (state.modal) closeDialog();
  stopHolding();
  const scope = preference('paletteScope');
  state.palette = { from, saved, highlighted: 0, items: [], scope: paletteScopeAvailable(scope) ? scope : 'all', historyAt: -1, draft: '', recording: null };
  state.dropdown.hidden = true;
  renderDropdown();
  document.documentElement.classList.add('palette-open'); // not 'palette': that is the panel's class, and its rule would lay out the whole page
  // From Alt+R it opens on its own: just the dimmed backdrop and the palette, the switcher isn't shown at all.
  document.documentElement.classList.toggle('palette-solo', from === 'shortcut');
  applyPaletteLook();
  elements.paletteScopes.dataset.scopes = ''; // (drawn anew: the language or the search's sources may have changed)
  elements.palette.hidden = false;
  elements.paletteInput.value = text;
  updateInert();
  elements.paletteInput.focus({ preventScroll: true });
  elements.paletteInput.setSelectionRange(text.length, text.length);
  const typed = paletteQuery(text).typed;
  if (typed) startSearch(typed);
  renderPalette();
  const opened = state.palette;
  getPaletteRecent().then((recent) => { state.paletteRecent = recent; if (state.palette === opened && !paletteQuery().typed) renderPalette(); }).catch(() => {});
  getPaletteQueries().then((queries) => {
    state.paletteQueries = queries;
    // Settings -> Command palette -> "Open with the last search": it, selected (typing replaces it).
    if (state.palette === opened && preference('paletteRemember') && !text && !elements.paletteInput.value && queries.length) setPaletteText(queries[0], true);
  }).catch(() => {});
  if (!sourceTab() && Number.isInteger(CONTEXT.sourceTab)) chrome.tabs.get(CONTEXT.sourceTab).then((tab) => { sourceTabInformation = tab; renderPalette(); }).catch(() => {});
}
// The search box with this text, and its results (a launch from Alt+Shift+F on a page: "site:" and the page's site).
function fillSearch(text) {
  if (state.palette) exitPalette();
  elements.search.value = state.query = text;
  state.dropdown.hidden = false;
  state.dropdown.highlighted = 0;
  state.dropdown.highlightedKey = null;
  startSearch(text.trim());
  flushSearch();
  elements.search.focus({ preventScroll: true });
}
// Back to the switcher, with the search box as it was.
function exitPalette() {
  const palette = state.palette;
  if (!palette) return;
  state.palette = null;
  cancelAnimationFrame(paletteFrame);
  paletteFrame = 0;
  clearTimeout(paletteCountTimer);
  closePops();
  document.documentElement.classList.remove('palette-open', 'palette-solo');
  elements.palette.hidden = true;
  elements.paletteList.replaceChildren();
  elements.paletteStatus.textContent = '';
  elements.paletteFoot.classList.remove('recording');
  elements.paletteInput.value = '';
  elements.paletteInput.removeAttribute('aria-activedescendant');
  updateInert();
  elements.search.value = state.query = palette.saved;
  state.dropdown.hidden = !palette.saved.trim();
  state.dropdown.highlighted = 0;
  state.dropdown.highlightedKey = null;
  flushSearch();
  elements.search.focus({ preventScroll: true });
}
// What a row does: a quick answer (money, the weather too) is copied, an action runs, a search result opens as it would
// from the dropdown, a web keyword's search opens; a money or weather question that failed is asked again; a line of "?"
// puts its sign or keyword in the box. What was typed is remembered (Alt+↑ brings it back).
async function paletteRun(item, { shift = false } = {}) {
  if (!item || state.done) return;
  if (item.kind === 'help') { if (item.fill) setPaletteText(item.fill); return; }
  if (item.kind === 'lookup') { if (item.status === 'failed') { lookups.delete(lookupKey(item.asked)); renderPalette(); } return; }
  rememberPaletteQuery();
  if (item.kind === 'web') return openPage(item.url);
  if (item.kind === 'quick') return copyQuick(item.result, shift);
  if (item.kind === 'action') return runAction(item.action, { keep: shift });
  return dropdownActivate(item, paletteQuery().typed);
}
async function paletteCopy(text) {
  if (!text) return;
  toast((await copyText(text)) ? translate('paletteCopied', { text }) : translate('copyFailed'));
}
// What Ctrl+C copies from the highlighted row: an answer's result, an action's name, a page's link.
function paletteCopyText(item) {
  if (!item) return '';
  if (item.kind === 'quick') return item.result.copy;
  if (item.kind === 'action') return paletteActionName(item.action);
  const page = paletteRowPage(item);
  return page ? page.url : '';
}
// Enter: the result; Shift+Enter (or the row's button): the whole expression.
function copyQuick(result, whole = false) {
  return paletteCopy(whole ? result.expression || result.copy : result.copy);
}
async function runAction(action, { keep = false } = {}) {
  if (state.done) return;
  if (action.remembered !== false) notePaletteRecent(action.id).then((recent) => { state.paletteRecent = recent; }).catch(() => {}); // (not one for this browser session only)
  const tab = action.tab ? sourceTab() : null;
  if (action.tab && !tab) return;
  if (action.opensView) exitPalette(); // what it opens takes the focus and the top layer
  try { await action.run(tab); } catch (error) { if (!state.done) toast(action.error ? action.error() : translate('actionFailed'), error); return; }
  if (state.done) return;
  const after = action.opensView ? 'switcher' : keep ? 'stay' : action.after;
  if (after === 'close') return finish('cancel');
  if (after === 'switcher') return exitPalette();
  renderPalette(); // stays: titles may have changed (Pin -> Unpin)
}
function rememberPaletteQuery() {
  const text = elements.paletteInput.value.trim();
  if (text) notePaletteQuery(text).then((queries) => { state.paletteQueries = queries; }).catch(() => {});
}

// ---- your pins and shortcuts (prefs.palettePinned, prefs.paletteKeys)
function setPalettePreferences(patch) {
  state.preferences = { ...(state.preferences || PREFERENCES_FALLBACK), ...patch };
  return updatePreferences(patch).catch(() => {});
}
async function togglePalettePin(action) {
  const pinned = preference('palettePinned');
  const name = paletteActionName(action);
  if (pinned.includes(action.id)) {
    await setPalettePreferences({ palettePinned: pinned.filter((id) => id !== action.id) });
    toast(translate('paletteUnpinned', { name }));
  } else {
    if (pinned.length >= LIMITS.PALETTE_PINNED) return toast(translate('palettePinsFull'));
    await setPalettePreferences({ palettePinned: [...pinned, action.id] });
    toast(translate('palettePinned', { name }));
  }
  if (state.palette) renderPalette();
}
async function removePaletteKey(action) {
  const keys = { ...preference('paletteKeys') };
  delete keys[action.id];
  await setPalettePreferences({ paletteKeys: keys });
  toast(translate('paletteKeyRemoved', { name: paletteActionName(action) }));
  if (state.palette) renderPalette();
}
// "Set shortcut…": the next key pressed with Ctrl or Alt becomes the action's (Esc gives up). The palette's bottom line says
// so meanwhile, and so do screen readers.
function startPaletteRecording(action) {
  const palette = state.palette;
  if (!palette) return;
  palette.recording = action;
  elements.paletteInput.focus({ preventScroll: true });
  renderPaletteFoot();
  clearTimeout(paletteCountTimer);
  elements.paletteStatus.textContent = paletteRecordingText(action);
}
function stopPaletteRecording() {
  state.palette.recording = null;
  elements.paletteStatus.textContent = '';
  renderPaletteFoot();
}
async function recordPaletteKey(event) {
  const action = state.palette.recording;
  if (event.key === 'Escape') { stopPaletteRecording(); return toast(translate('paletteKeyCancelled')); }
  const combo = eventCombo(event);
  const control = IS_MAC ? '⌘' : 'Ctrl', alt = IS_MAC ? '⌥' : 'Alt';
  if (!isPaletteCombo(combo)) return toast(translate('paletteKeyInvalid', { control, alt })); // (still waiting)
  const key = keyHint(combo).text;
  if (PALETTE_RESERVED.has(combo)) return toast(translate('paletteKeyReserved', { key }));
  const owner = paletteComboOwner(combo);
  if (owner && owner.id !== action.id) return toast(translate('paletteKeyTaken', { key, name: paletteActionName(owner) }));
  const keys = preference('paletteKeys');
  if (!(action.id in keys) && Object.keys(keys).length >= LIMITS.PALETTE_KEYS) { stopPaletteRecording(); return toast(translate('actionFailed')); }
  stopPaletteRecording();
  await setPalettePreferences({ paletteKeys: { ...keys, [action.id]: combo } });
  toast(translate('paletteKeySet', { key, name: paletteActionName(action) }));
  if (state.palette) renderPalette();
}

// ---- what was typed before (Alt+↑ older, Alt+↓ newer, back to what was being typed)
function paletteHistoryStep(direction) {
  const palette = state.palette;
  const queries = state.paletteQueries;
  if (!queries.length) return;
  if (palette.historyAt === -1) palette.draft = elements.paletteInput.value;
  const next = Math.max(-1, Math.min(queries.length - 1, palette.historyAt + direction));
  if (next === palette.historyAt) return;
  palette.historyAt = next;
  setPaletteText(next === -1 ? palette.draft : queries[next]);
}
// Put this in the box (the cursor at its end, or all of it selected) and show what it finds now.
function setPaletteText(text, select = false) {
  const palette = state.palette;
  if (!palette) return;
  elements.paletteInput.value = text;
  elements.paletteInput.focus({ preventScroll: true });
  if (select) elements.paletteInput.select(); else elements.paletteInput.setSelectionRange(text.length, text.length);
  palette.highlighted = 0;
  palette.highlightedKey = null;
  startSearch(paletteQuery().typed);
  renderPalette();
}

function paletteKey(event) {
  const key = event.key;
  const palette = state.palette;
  const target = event.target instanceof Element ? event.target : null;
  if (target && target.closest('.menu')) return; // a row's menu has its own keys
  if (palette.recording) {
    if (MODIFIERS.has(key) || key === 'Shift' || event.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) recordPaletteKey(event);
    return;
  }
  if (MODIFIERS.has(key) || key === 'Shift') return;
  if (event.isComposing) return; // the input method's keys (Esc cancels it, the arrows pick), as in the search box
  const typing = key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey;
  if (paletteFrame && !typing) renderPalette(); // act on what was just typed
  // One layer per press: a held Esc leaves the palette and stops there.
  if (key === 'Escape') { event.preventDefault(); event.stopPropagation(); if (event.repeat) return; return palette.from === 'shortcut' ? finish('cancel') : exitPalette(); }
  if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.code === 'KeyK') {
    event.preventDefault();
    if (palette.from === 'shortcut') { elements.paletteInput.focus({ preventScroll: true }); elements.paletteInput.select(); } else exitPalette();
    return;
  }
  // An action's shortcut (yours, or the switcher's own for it) runs it from anywhere in the palette.
  const combo = event.ctrlKey || event.metaKey || event.altKey ? eventCombo(event) : '';
  const owner = combo && !PALETTE_RESERVED.has(combo) ? paletteComboOwner(combo) : null;
  if (owner) {
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat || !keysAllowed()) return;
    const action = paletteActions().find((x) => x.id === owner.id);
    if (!action) return toast(translate('paletteKeyUnavailable', { name: paletteActionName(owner) }));
    rememberPaletteQuery();
    return runAction(action);
  }
  const plain = !event.ctrlKey && !event.metaKey && !event.altKey;
  const chip = target && target.closest('.palette-scope');
  if (chip && plain) {
    const chips = [...elements.paletteScopes.children];
    const i = chips.indexOf(chip);
    if (key === 'ArrowLeft' || key === 'ArrowRight' || key === 'Home' || key === 'End') {
      event.preventDefault();
      const next = key === 'Home' ? 0 : key === 'End' ? chips.length - 1 : (i + ahead(key) + chips.length) % chips.length;
      return choosePaletteScope(chips[next].dataset.scope, true);
    }
    if (key === 'Enter' || key === ' ') return; // (presses the chip)
  }
  if ((key === 'F10' && event.shiftKey && plain) || key === 'ContextMenu') {
    event.preventDefault();
    const item = palette.items[palette.highlighted];
    const row = elements.paletteList.querySelector('[aria-selected="true"]');
    if (item && row && paletteHasMenu(item)) paletteRowMenu(item, row);
    return;
  }
  if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && /^Digit[1-9]$/.test(event.code)) {
    event.preventDefault();
    if (event.repeat || !keysAllowed()) return;
    const item = palette.items[Number(event.code.slice(5)) - 1];
    if (item) return paletteRun(item);
    return;
  }
  if (event.altKey && !event.ctrlKey && !event.metaKey && (key === 'ArrowUp' || key === 'ArrowDown')) { event.preventDefault(); return paletteHistoryStep(key === 'ArrowUp' ? 1 : -1); }
  if (key === 'ArrowDown' || key === 'ArrowUp') {
    event.preventDefault();
    if (target !== elements.paletteInput) elements.paletteInput.focus({ preventScroll: true });
    return paletteMove(key === 'ArrowDown' ? 1 : -1);
  }
  if (key === 'PageDown' || key === 'PageUp') { event.preventDefault(); return paletteMoveTo(palette.highlighted + (key === 'PageDown' ? PALETTE_PAGE : -PALETTE_PAGE)); }
  if ((event.ctrlKey || event.metaKey) && (key === 'Home' || key === 'End')) { event.preventDefault(); return paletteMoveTo(key === 'Home' ? 0 : palette.items.length - 1); }
  if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.code === 'KeyC' && target === elements.paletteInput && elements.paletteInput.selectionStart === elements.paletteInput.selectionEnd) {
    const text = paletteCopyText(palette.items[palette.highlighted]);
    if (text) { event.preventDefault(); paletteCopy(text); }
    return;
  }
  if (key === 'Enter') {
    event.preventDefault();
    if (event.repeat) return;
    if (!keysAllowed()) return finish('cancel');
    return paletteRun(palette.items[palette.highlighted], { shift: event.shiftKey });
  }
  if (key === 'Backspace' && !elements.paletteInput.value && plain) { // (a held one, emptying the box, stops there)
    event.preventDefault();
    if (event.repeat) return;
    const first = paletteScopeAvailable(preference('paletteScope')) ? preference('paletteScope') : 'all';
    if (palette.scope !== first) return choosePaletteScope(first); // (another place chosen: back to where it opened first)
    if (palette.from === 'switcher') exitPalette();
    return;
  }
  if (target !== elements.paletteInput && typing) elements.paletteInput.focus({ preventScroll: true });
}
function onPaletteInput() {
  const palette = state.palette;
  if (!palette) return;
  palette.historyAt = -1;
  palette.highlighted = 0;
  palette.highlightedKey = null;
  startSearch(paletteQuery().typed);
  if (!paletteFrame) paletteFrame = requestAnimationFrame(() => { paletteFrame = 0; renderPalette(); });
}

// ---- what the palette's actions call that had no function of their own
// Zoom the tab in or out one of Chrome's steps (d = 1 / -1), or back to 100 % (d = 0).
function nextZoom(zoom, direction) {
  if (!direction) return 1;
  const list = direction > 0 ? ZOOMS : [...ZOOMS].reverse();
  return list.find((x) => (direction > 0 ? x > zoom + 0.001 : x < zoom - 0.001)) ?? list[list.length - 1];
}
async function zoomTab(tab, direction) {
  const next = nextZoom(await chrome.tabs.getZoom(tab.id), direction);
  await chrome.tabs.setZoom(tab.id, next);
  toast(translate('paletteZoomed', { level: new Intl.NumberFormat(uiLang(), { style: 'percent' }).format(next) }));
}
// Full screen on or off for the window Windowful tabs was opened from.
async function toggleFullscreen() {
  const browserWindow = await chrome.windows.get(CONTEXT.sourceWindow);
  await chrome.windows.update(CONTEXT.sourceWindow, { state: browserWindow.state === 'fullscreen' ? 'normal' : 'fullscreen' });
}
// "Open links…": a box to paste any text into (a mail, a chat, a list); every address in it (utils/web.js linksIn) opens,
// each once, in a tab of its own: in this window, a new window or a new tab group. How many it found shows as you paste;
// more than LINKS_CONFIRM at once are asked about first (Open again, or Back). Ctrl+Enter opens, Esc closes.
const LINKS_CONFIRM = 20;
const LINKS_WHERE = [{ id: 'here', label: 'linksHere' }, { id: 'window', label: 'linksWindow' }, { id: 'group', label: 'linksGroup' }];
// Whether the browser opens file: addresses for Windowful tabs, so the dialog finds them: Firefox never does, Chrome only
// with "Allow access to file URLs" on (else it refuses such a tab, and a new window with one, whole). (Never asked in
// Firefox: no bridge needed.)
const fileLinksOpen = () => (IS_FIREFOX || !chrome.extension || !chrome.extension.isAllowedFileSchemeAccess ? Promise.resolve(false)
  : chrome.extension.isAllowedFileSchemeAccess().then((allowed) => allowed === true, () => false));
function openLinksDialog() {
  const form = makeElement('form', 'links-form', null, 'links-form');
  const title = makeElement('h3', '', translate('linksTitle'), 'dialog-title');
  title.id = 'dlg-title';
  const box = makeElement('textarea', 'links-input', null, 'links-input');
  box.placeholder = translate('linksPlaceholder');
  box.spellcheck = false;
  box.setAttribute('aria-labelledby', 'dlg-title');
  box.setAttribute('aria-describedby', 'links-count');
  const count = makeElement('p', 'note links-count', null, 'links-count');
  count.id = 'links-count';
  count.setAttribute('aria-live', 'polite');
  const where = makeElement('div', 'links-where', null, 'links-where');
  where.setAttribute('role', 'radiogroup');
  where.setAttribute('aria-labelledby', 'links-where-heading');
  const whereHeading = makeElement('span', 'links-where-heading', translate('linksWhere'), 'links-where-heading');
  whereHeading.id = 'links-where-heading';
  where.append(whereHeading);
  for (const choice of LINKS_WHERE.filter((x) => x.id !== 'group' || !!chrome.tabs.group)) { // (tab groups: where the browser has them)
    const option = makeElement('label', 'check', null, 'links-where-option');
    const radio = makeElement('input', '', null, 'links-where-' + choice.id);
    radio.type = 'radio';
    radio.name = 'links-where';
    radio.value = choice.id;
    radio.checked = choice.id === 'here';
    option.append(radio, makeElement('span', '', translate(choice.label), 'links-where-label'));
    where.append(option);
  }
  const row = makeElement('div', 'row', null, 'links-buttons');
  const cancel = button('links-cancel', '', 'quiet', () => { if (confirming) { confirming = false; update(); box.focus(); } else closeDialog(); });
  const open = makeElement('button', 'button primary', null, 'links-open');
  open.type = 'submit';
  open.title = IS_MAC ? '⌘Enter' : 'Ctrl+Enter';
  row.append(makeElement('span', 'grow', null, 'links-spacer'), cancel, open);
  form.append(title, paragraph(translate('linksText')), box, count, where, row);
  let links = [], confirming = false, files = false;
  const find = () => { links = linksIn(box.value, { files }); };
  const update = () => {
    count.textContent = confirming ? translate('linksMany', { count: links.length }) : translate('linksCount', { count: links.length });
    count.classList.toggle('links-many', confirming);
    open.textContent = translate('linksOpen', { count: links.length });
    open.disabled = !links.length;
    cancel.textContent = translate(confirming ? 'linksBack' : 'cancel');
  };
  box.addEventListener('input', () => { find(); confirming = false; update(); });
  fileLinksOpen().then((allowed) => { files = allowed; if (allowed && box.isConnected && box.value) { find(); update(); } }); // (file: addresses count only where they open)
  box.addEventListener('keydown', (event) => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); form.requestSubmit(); } });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!links.length || !pointerAllowed()) return;
    if (links.length > LINKS_CONFIRM && !confirming) { confirming = true; update(); return open.focus(); }
    const checked = form.querySelector('input[name="links-where"]:checked');
    closeDialog();
    openLinks(links, checked ? checked.value : 'here').catch((error) => toast(translate('actionFailed'), error));
  });
  update();
  showDialog('links', [form]);
}
// Open these addresses (`where`: 'here', 'window' or 'group'). In a new window it shows them (Windowful tabs closes); else they
// open behind it, at the end of the window, and it shows them. One the browser refuses is left out: a new window refused
// whole (it refuses all of it for one of them) is made one by one instead, with the first it opens, the others in it.
async function openLinks(urls, where) {
  if (where === 'window') {
    if (await chrome.windows.create({ url: urls, focused: true }).then(() => true, () => false)) return finish('switch');
    let made = null, i = 0;
    for (; !made && i < urls.length; i++) made = await chrome.windows.create({ url: urls[i], focused: true }).catch(() => null);
    if (!made) throw new Error('no window opened');
    for (const url of urls.slice(i)) await chrome.tabs.create({ url, windowId: made.id, active: false }).catch(() => {});
    return finish('switch');
  }
  const made = [];
  for (const url of urls) { const tab = await chrome.tabs.create({ url, windowId: CONTEXT.sourceWindow, active: false }).catch(() => null); if (tab) made.push(tab.id); }
  if (!made.length) throw new Error('no tab opened');
  const groupId = where === 'group' ? await putInGroup(made, { title: '', color: nextColor(CONTEXT.sourceWindow) }, CONTEXT.sourceWindow) : null;
  await reload();
  const group = groupId !== null ? state.groups.get(groupId) : null;
  toast(group ? translate('groupAddedCount', { count: made.length, name: groupName(group) }) : translate('openedCount', { count: made.length }));
}
// ---------------------------------------------------------------- dialogs
// The dialogs in the middle of the switcher: the first-run tour, "What’s new", the review prompt, Bookmark… While one
// is open it owns the keyboard (Esc closes it, not the switcher). None shows by itself while Alt is still held from
// the shortcut (whenTapMode), so a quick Alt+Q flick is never interrupted.
let asking = false; // a browser permission prompt is open: its focus change must not close us

const keyLabel = (windowsLabel, mac) => makeElement('kbd', '', IS_MAC && mac ? mac : windowsLabel, 'dialog-key');
const paragraph = (...parts) => { const paragraphElement = makeElement('p', '', null, 'dialog-text'); paragraphElement.append(...parts); return paragraphElement; };
const button = (testid, label, className, action) => { const buttonElement = makeElement('button', 'button ' + (className || ''), label, testid); buttonElement.type = 'button'; buttonElement.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) action(); }); return buttonElement; };

let dialogBack = null; // what had the focus before the dialog opened: it gets it back
function showDialog(kind, nodes) {
  if (!state.modal) dialogBack = document.activeElement;
  state.modal = kind;
  elements.dialog.replaceChildren(...nodes);
  elements.modal.hidden = false;
  elements.modal.classList.toggle('tour', kind === 'tour');
  elements.dialog.classList.toggle('manual', kind === 'tour');
  elements.dialog.classList.toggle('bookmark-dialog', kind === 'bookmark' || kind === 'bookmark-edit');
  elements.dialog.classList.toggle('whats-new-dialog', kind === 'whats-new');
  updateInert();
  const first = elements.dialog.querySelector('textarea, .primary') || elements.dialog.querySelector('button');
  if (first) first.focus({ preventScroll: true });
}
function closeDialog() {
  state.modal = null;
  elements.modal.hidden = true;
  updateInert();
  document.querySelectorAll('.tour-highlight').forEach((element) => element.classList.remove('tour-highlight'));
  document.documentElement.classList.remove('tour-picking');
  const back = dialogBack;
  dialogBack = null;
  (back && back !== document.body && back.isConnected ? back : elements.search).focus({ preventScroll: true });
}
// Something begun is on screen: a dialog, the palette, the jump letters, Settings or another view, the drawer, the big
// preview, a menu, a small card (a rename, a note: closePops would throw away what is typed in it), or a search. What
// shows by itself (the tour, "What’s new", the review prompt) never comes over it.
const userBusy = () => !!(state.modal || state.palette || state.jump || topLayer() || document.querySelector('.menu, .popover') || elements.search.value);
function whenTapMode(callback) {
  const startTime = performance.now();
  const tick = () => {
    if (state.done || userBusy()) return; // closed, or already busy: don't interrupt
    if (!state.holding) return callback();
    if (performance.now() - startTime < 10000) setTimeout(tick, 150); // Alt still held from the shortcut: wait for the release
  };
  setTimeout(tick, 350);
}

// ---- first-run tour: short cards in the accent colour, each pointing at what it explains.
const keyRows = (...rows) => { const container = makeElement('div', 'keys', null, 'dialog-keys'); rows.forEach(([keys, word]) => { const comboElement = makeElement('span', '', null, 'dialog-keys-combo'); comboElement.append(...keys); container.append(comboElement, makeElement('span', '', word, 'dialog-keys-action')); }); return container; };
const ALT = IS_MAC ? '⌥' : 'Alt+';
const PALETTE_KEY = IS_MAC ? '⌥R' : 'Alt+R'; // the 'open-palette' command's suggested key (manifest.json)

// The work step's word on the browser's own right-click menus, with their items' names (while Settings has them shown).
const browserMenusTip = () => (preference('browserMenus') ? [paragraph(translate('tourWorkMenus', { add: translate('menuAddToWorkspace'), star: translate('menuStar') }))] : []);
// `when`: shown only if that is on screen. `picking`: the step shows every card's tick box.
const TOUR_ALL = [
  { id: 'switch', title: () => translate('tourSwitchTitle'), highlight: '.card[aria-selected="true"]', body: () => [
    paragraph(translate('tourSwitchBody')),
    keyRows([[keyLabel(ALT + 'Q')], translate('keyPreviousTab')], [[keyLabel(ALT + 'W')], translate('keyNextTab')], [[keyLabel(ALT + 'E')], translate('keyStay')])] },
  { id: 'move', title: () => translate('tour2Title'), highlight: '.card[aria-selected="true"]', body: () => [
    keyRows([[keyLabel('←'), keyLabel('→'), keyLabel('↑'), keyLabel('↓')], translate('keyPick')], [[keyLabel(ALT + '1'), keyLabel('…'), keyLabel(ALT + '9')], translate('keyNumber')], [[keyLabel(ALT + 'J')], translate('keyJumpLetters')],
      [[keyLabel('Enter')], translate('keyOpen')], [[keyLabel('Space')], translate('keyPreview')], [[keyLabel('F2')], translate('keyRename')],
      [[keyLabel('Del', '⌘⌫')], translate('keyClose')], [[keyLabel('Ctrl+Z', '⌘Z')], translate('keyUndo')], [[keyLabel('Shift+F10')], translate('keyActions')], [[keyLabel('Esc')], translate('keyLeave')]),
    paragraph(translate('tourKeysMore'))] },
  { id: 'search', title: () => translate('tour3Title'), highlight: '.search', body: () => [paragraph(translate('tour3Body')), keyRows([[keyLabel('Ctrl+F', '⌘F')], translate('keySearch')])] },
  { id: 'palette', title: () => translate('tourPaletteTitle'), highlight: '.search', body: () => [paragraph(translate('tourPaletteBody', { key: PALETTE_KEY })), keyRows([[keyLabel('>'), keyLabel('Ctrl+K', '⌘K')], translate('keyPaletteIn')])] },
  { id: 'groups', title: () => translate('tourGroupsTitle'), highlight: '.group-tile', when: () => !!document.querySelector('.group-tile'), body: () => [paragraph(translate('tourGroupsBody'))] },
  { id: 'work', title: () => translate('tourWorkTitle'), highlight: '#workspaces', body: () => [paragraph(translate('tourWorkBody')), ...browserMenusTip(),
    keyRows([[keyLabel('Alt+Shift+1', '⌥⇧1'), keyLabel('…'), keyLabel('Alt+Shift+9', '⌥⇧9')], translate('keyWorkspace')], [[keyLabel(ALT + 'A')], translate('keyAddToWorkspace')], [[keyLabel('Alt+Shift+`', '⌥⇧`')], translate('keyPagePreviousWorkspace')],
      [[keyLabel('Alt+Shift+]', '⌥⇧]'), keyLabel('Alt+Shift+[', '⌥⇧[')], translate('keyWorkspaceStep')],
      [[keyLabel('Alt+↓', '⌥↓')], translate('keySearchSource')], [[keyLabel('Alt+L', '⌥L')], translate('keyRelated')])] },
  { id: 'cards', title: () => translate('tourCardsTitle'), highlight: '.card[aria-selected="true"]', body: () => [paragraph(translate('tourCardsBody', { buttons: preference('cardButtons'), key: 'Shift+F10' })), paragraph(translate('tourCardsMouse', { key: IS_MAC ? '⌘' : 'Ctrl' }))] },
  { id: 'later', title: () => translate('tourLaterTitle'), highlight: '#menu-button', body: () => [paragraph(translate('tourLaterBody'))] },
  { id: 'views', title: () => translate('tourViewsTitle'), highlight: '#menu-button', body: () => [paragraph(translate('tourViewsBody')), keyRows([[keyLabel('Ctrl+H', '⌘Y')], translate('keyHistory')], [[keyLabel('Ctrl+Shift+O', '⌘⌥B')], translate('keyBookmarks')])] },
  { id: 'many', title: () => translate('tourManyTitle'), highlight: '.card[aria-selected="true"] .pick', picking: true, body: () => [paragraph(translate('tourManyBody', { key: IS_MAC ? '⌘' : 'Ctrl' }))] },
  { id: 'sort', title: () => translate('tourSortTitle'), highlight: '.sort-box', body: () => [paragraph(translate('tourSortBody'))] },
  { id: 'windows', title: () => translate('tourWindowTitle'), highlight: '#windows', when: () => !elements.windows.hidden, body: () => [paragraph(translate('tourWindowBody'))] },
  { id: 'player', title: () => translate('tourPlayerTitle'), highlight: '#player', when: () => !elements.player.hidden, body: () => [paragraph(translate('tourPlayerBody'))] },
  { id: 'settings', title: () => translate('tourSettingsTitle'), highlight: '#menu-button', body: () => [paragraph(translate('tourSettingsBody'))] },
];
let TOUR = TOUR_ALL;
let tourAt = 0;
function tourStep(i) {
  if (i === 0) TOUR = TOUR_ALL.filter((x) => !x.when || x.when());
  tourAt = Math.max(0, Math.min(TOUR.length - 1, i));
  const step = TOUR[tourAt];
  const last = tourAt === TOUR.length - 1;
  document.querySelectorAll('.tour-highlight').forEach((element) => element.classList.remove('tour-highlight'));
  document.documentElement.classList.toggle('tour-picking', !!step.picking); // (before the tick box is looked for)
  const selector = typeof step.highlight === 'function' ? step.highlight() : step.highlight;
  const target = selector && document.querySelector(selector);
  if (target) target.classList.add('tour-highlight');
  const row = makeElement('div', 'row', null, 'tour-buttons');
  row.append(makeElement('span', 'step-of', `${tourAt + 1} / ${TOUR.length}`, 'tour-step-of'), makeElement('span', 'grow', null, 'tour-spacer'));
  if (tourAt > 0) row.append(button('tour-back', translate('back'), 'quiet', () => tourStep(tourAt - 1)));
  if (!last) row.append(button('tour-skip', translate('skip'), 'quiet', endTour));
  row.append(button(last ? 'tour-done' : 'tour-next', translate(last ? 'done' : 'next'), 'primary', () => (last ? endTour() : tourStep(tourAt + 1))));
  const title = makeElement('h3', '', step.title(), 'dialog-title');
  title.id = 'dlg-title';
  const stepNumber = makeElement('span', 'num', String(tourAt + 1), 'tour-step-number');
  showDialog('tour', [stepNumber, title, ...step.body(), row]);
  placeTour(target);
}

// The tour card sits next to what it talks about, on the side with the most room, so it covers as
// little of the switcher as it can. With nothing to point at, it sits in the middle.
function placeTour(target) {
  const dialog = elements.dialog;
  dialog.style.left = dialog.style.top = '';
  dialog.removeAttribute('data-side');
  if (!target) return;
  if (target.scrollIntoViewIfNeeded) target.scrollIntoViewIfNeeded(false);
  const bounds = target.getBoundingClientRect(), windowWidth = window.innerWidth, windowHeight = window.innerHeight;
  const dialogWidth = dialog.offsetWidth, dialogHeight = dialog.offsetHeight, gap = 18;
  const room = { right: windowWidth - bounds.right, left: bounds.left, below: windowHeight - bounds.bottom, above: bounds.top };
  // Things along the top strip (the search box, the toolbar) get the card below them; others beside.
  const topStrip = bounds.bottom < 150 && room.below >= dialogHeight + gap;
  const side = topStrip ? 'below' : room.right >= dialogWidth + gap ? 'right' : room.left >= dialogWidth + gap ? 'left' : room.below >= dialogHeight + gap ? 'below' : room.above >= dialogHeight + gap ? 'above' : 'right';
  const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
  let x, y;
  if (side === 'right' || side === 'left') { x = side === 'right' ? bounds.right + gap : bounds.left - gap - dialogWidth; y = clamp(bounds.top + bounds.height / 2 - dialogHeight / 2, 12, windowHeight - dialogHeight - 12); }
  else { y = side === 'below' ? bounds.bottom + gap : bounds.top - gap - dialogHeight; x = clamp(bounds.left + bounds.width / 2 - dialogWidth / 2, 12, windowWidth - dialogWidth - 12); }
  dialog.style.left = clamp(x, 12, windowWidth - dialogWidth - 12) + 'px';
  dialog.style.top = clamp(y, 12, windowHeight - dialogHeight - 12) + 'px';
  dialog.dataset.side = side;
  // the arrow points at the middle of the target
  dialog.style.setProperty('--anchor-x', clamp(bounds.left + bounds.width / 2 - parseFloat(dialog.style.left), 48, dialogWidth - 18) + 'px');
  dialog.style.setProperty('--anchor-y', clamp(bounds.top + bounds.height / 2 - parseFloat(dialog.style.top), 48, dialogHeight - 18) + 'px'); // below the step number in the corner
}
function endTour() {
  updateOnboard({ tour: true, flyout: true }).catch(() => {});
  closeDialog();
}

// ---- "How is Windowful tabs working for you?": two steps, at most twice (utils/review.js has the timing).
// Same rules for everyone, and every answer still offers the store review. The answer itself stays
// on this computer; the buttons only open pages on the site, where people send what they choose.
const openUrl = async (url) => { try { await chrome.tabs.create({ url, windowId: CONTEXT.sourceWindow, active: true }); } catch {} finish('switch'); };
const reviewDone = () => updateReview((review) => ({ ...review, done: true })).catch(() => {});
const goReview = async () => { await reviewDone(); openUrl(REVIEW_URL); };

function askStep1() {
  const title = makeElement('h3', '', translate('askTitle'), 'dialog-title');
  title.id = 'dlg-title';
  const faces = makeElement('div', 'faces', null, 'ask-moods');
  for (const [label, mood] of [['moodGood', 'good'], ['moodOkay', 'okay'], ['moodBad', 'bad']]) faces.append(button('ask-mood-' + mood, translate(label), '', () => askStep2(mood)));
  const row = makeElement('div', 'row', null, 'ask-buttons');
  row.append(button('ask-dont-ask', translate('dontAsk'), 'quiet', () => { reviewDone(); closeDialog(); }), makeElement('span', 'grow', null, 'ask-spacer'), button('ask-not-now', translate('notNow'), 'quiet', closeDialog));
  showDialog('ask', [title, paragraph(translate('askBody')), faces, row]);
}
function askStep2(mood) {
  const good = mood === 'good';
  const title = makeElement('h3', '', translate(good ? 'askGoodTitle' : 'askBadTitle'), 'dialog-title');
  title.id = 'dlg-title';
  const row = makeElement('div', 'row', null, 'ask-buttons');
  if (good) row.append(button('ask-review', translate('reviewButton'), 'primary', goReview));
  else row.append(button('ask-survey', translate('surveyButton'), 'primary', async () => { await reviewDone(); openUrl(siteUrl('/survey', 'extension-prompt', '&mood=' + mood)); }), button('ask-review', translate('reviewButton'), '', goReview));
  row.append(makeElement('span', 'grow', null, 'ask-spacer'), button('ask-not-now', translate('notNow'), 'quiet', closeDialog));
  showDialog('ask', [title, paragraph(translate(good ? 'askGoodBody' : 'askBadBody')), row, makeElement('p', 'note', translate('askNote'), 'ask-note')]);
}
function askLater() { closeDialog(); }

// ---- "What’s new": the notes of the latest versions, from CHANGELOG.md (utils/changelog.js, which `npm run changelog`
// writes; read only when they show). They show by themselves once after an update, for the versions since the one
// whose notes showed last (onboard.seen: firstRun), and on asking: the menu (☰), the palette, the toolbar button's
// menu (launch show: 'whats-new'), with the latest versions. The notes are in English, as written; the rest is translated.
const WHATS_NEW_MAX = 6; // versions at most: "All changes" (CHANGELOG.md on GitHub) has every one
const loadReleases = () => import('./utils/changelog.js').then((module) => module.RELEASES);
// The heading of each kind of change (the changelog's "### Added", …).
const RELEASE_HEADINGS = {
  added: { label: 'whatsNewAdded' }, changed: { label: 'whatsNewChanged' }, deprecated: { label: 'whatsNewDeprecated' },
  removed: { label: 'whatsNewRemoved' }, fixed: { label: 'whatsNewFixed' }, security: { label: 'whatsNewSecurity' },
};
// A release's day ("2026-11-28") as the interface's language writes it ("28 November 2026", "28. November 2026").
const releaseDay = (date) => {
  const [year, month, day] = date.split('-').map(Number);
  try { return new Intl.DateTimeFormat(uiLang(), { dateStyle: 'long', timeZone: 'UTC' }).format(Date.UTC(year, month - 1, day)); } catch { return date; }
};

/**
 * Show the notes. `since`: the version whose notes showed last (by itself, after an update: the versions after it);
 * without it, the latest versions. The version running counts as seen from then on. Resolves to whether it showed.
 */
async function showWhatsNew({ since = '' } = {}) {
  const notes = await loadReleases();
  if (state.done || (since && userBusy())) return false; // (by itself: never over what was begun meanwhile; it shows at the next open)
  const { releases, more } = releasesToShow(notes, { current: VERSION, since, max: WHATS_NEW_MAX });
  updateOnboard((onboard) => (compareVersions(VERSION, onboard.seen) > 0 ? { seen: VERSION } : {})).catch(() => {}); // (an older version run again doesn't make newer notes new)
  notesShown = true;
  paintWhatsNewDot(false);
  if (!releases.length) { if (!since) openUrl(CHANGELOG_URL); return false; } // (no notes here: every version's, on GitHub)
  closePops();
  const title = makeElement('h3', '', translate('whatsNewTitle'), 'dialog-title');
  title.id = 'dlg-title';
  const body = makeElement('div', 'whats-new-body', null, 'whats-new-body');
  // It can take the focus, so the keyboard scrolls it (scrollNotes too, from the buttons).
  body.tabIndex = 0;
  body.setAttribute('role', 'region');
  body.setAttribute('aria-labelledby', 'dlg-title');
  for (const release of releases) body.append(releaseBlock(release));
  if (more) body.append(makeElement('p', 'note whats-new-more', translate('whatsNewMore'), 'whats-new-more'));
  const allChanges = button('whats-new-all', translate('whatsNewAll'), 'quiet', () => openUrl(CHANGELOG_URL));
  allChanges.title = translate('whatsNewAllTitle');
  const row = makeElement('div', 'row', null, 'whats-new-buttons');
  row.append(allChanges, makeElement('span', 'grow', null, 'whats-new-spacer'), button('whats-new-close', translate('whatsNewGotIt'), 'primary', closeDialog));
  const english = uiLang() === 'en' ? [] : [makeElement('p', 'note', translate('whatsNewEnglish'), 'whats-new-english')];
  showDialog('whats-new', [title, ...english, body, row]);
  return true;
}
// Updated, and the new version's notes not read yet (people who only ever flick Alt+Q never see them show by themselves): a
// dot on ☰ and on its "What’s new", which screen readers are told of too. Gone once they show (`notesShown`: here, even
// before what was read of them at the start says they are read).
let notesShown = false;
function paintWhatsNewDot(unread) {
  for (const [button, dot] of [[elements.menuButton, byId('menu-dot')], [byId('whats-new-button'), byId('whats-new-dot')]]) {
    dot.hidden = !unread;
    if (unread) button.setAttribute('aria-description', translate('whatsNewUnread', { version: VERSION }));
    else button.removeAttribute('aria-description');
  }
}
// One version: its number and day, then its changes by kind, each a list.
function releaseBlock(release) {
  const block = makeElement('section', 'whats-new-release', null, 'whats-new-release');
  const head = makeElement('div', 'whats-new-head', null, 'whats-new-head');
  const date = makeElement('time', 'whats-new-date', releaseDay(release.date), 'whats-new-date');
  date.dateTime = release.date;
  head.append(makeElement('h4', 'whats-new-version', translate('whatsNewVersion', { version: release.version }), 'whats-new-version'), date);
  block.append(head);
  for (const section of release.sections) {
    if (Object.hasOwn(RELEASE_HEADINGS, section.kind)) block.append(makeElement('h5', 'whats-new-kind', translate(RELEASE_HEADINGS[section.kind].label), 'whats-new-kind')); // (changes of no kind: no heading)
    const list = releaseList(section.items);
    list.lang = 'en'; // (as written: its words read and break as English, left to right in Arabic and Hebrew too)
    list.dir = 'ltr';
    block.append(list);
  }
  return block;
}
// The changes as a list; a change with points of its own has them as a list inside it.
function releaseList(items, depth = 0) {
  const list = makeElement('ul', 'whats-new-list', null, depth ? 'whats-new-subitems' : 'whats-new-items');
  for (const item of items) {
    const row = makeElement('li', '', null, depth ? 'whats-new-subitem' : 'whats-new-item');
    row.append(...markdownNodes(typeof item === 'string' ? item : item.text));
    if (item.items && item.items.length) row.append(releaseList(item.items, depth + 1));
    list.append(row);
  }
  return list;
}
// A changelog line's `code` and **bold** as such, links as their text: built as nodes, never parsed as HTML.
function markdownNodes(text) {
  return inlineMarkdown(text).map((run) => {
    let node = run.code ? makeElement('code', '', run.text, 'whats-new-code') : document.createTextNode(run.text);
    if (run.strong) { const strong = makeElement('strong', '', null, 'whats-new-strong'); strong.append(node); node = strong; }
    return node;
  });
}
// The arrows, PgUp / PgDn, Home and End scroll the notes while the focus is on a button below them, as they would
// on the notes themselves. True when the key was one of them.
function scrollNotes(event) {
  const notes = elements.dialog.querySelector('.whats-new-body');
  if (!notes || notes.contains(event.target) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;
  const page = notes.clientHeight * 0.9;
  const to = { ArrowDown: notes.scrollTop + 40, ArrowUp: notes.scrollTop - 40, PageDown: notes.scrollTop + page, PageUp: notes.scrollTop - page, Home: 0, End: notes.scrollHeight }[event.key];
  if (to === undefined) return false;
  event.preventDefault();
  notes.scrollTop = to;
  return true;
}

// What a launch can ask to show at once (launch show: the toolbar button's menu, a page's, Alt+Shift+J on a page), an open
// switcher too (MESSAGE.CYCLE), and one still loading (READY's answer: asked for meanwhile). Shown once the cards are
// current. `detail`: what follows its name (a workspace's id).
const SHOWN_AT_LAUNCH = {
  'whats-new': () => showWhatsNew().catch((error) => toast(translate('actionFailed'), error)),
  settings: () => { if (!settingsOpen()) openSettings(elements.menuButton); },
  jump: () => startJump(),
  duplicates: () => showDuplicates(),
  'save-window': () => saveWindowAsWorkspace(),
  workspace: (id) => nameNewWorkspace(id).catch((error) => toast(translate('actionFailed'), error)),
  downloads: (detail) => showDownloadsAtLaunch(detail),
  highlights: () => openHighlights().catch((error) => toast(translate('actionFailed'), error)),
};
// The media downloader, from a right-click menu: open (if it isn't), on a kind ('video'), or looking up a link ('link:https://…')
// once the page's own media is found.
function showDownloadsAtLaunch(detail) {
  if (!downloadsOpen()) openDownloads();
  if (!downloadsOpen()) return;
  if (/^link:/i.test(detail)) {
    downloader.pendingLink = detail.slice(5);
    if (downloader.answer && !downloader.loading) runPendingLink();
  } else if (detail) {
    downloader.kind = detail.toLowerCase();
    downloader.kindChosen = true;
    renderDownloads();
  }
}
function showAtLaunch(show) {
  const shown = launchShow(show);
  if (!shown) return;
  if (state.palette) exitPalette();
  stopHolding();
  SHOWN_AT_LAUNCH[shown.kind](shown.detail);
}

// ---- "Bookmark…" (a tab's menu, a recently closed one's, a group's, the ticked tabs' ⋯, the palette): pages
// ([{ title, url }]) saved as Chrome bookmarks in the folder you choose. A dialog: the name (one page), the folders
// as a tree (a box finds one by name, ↑/↓ move, "New folder" makes one inside the chosen one), then Save. It starts
// on the folder last saved into (view.markFolder). A page already in that folder isn't added again, only renamed.
// The note that follows has Undo, which takes the new bookmarks out again.
const pageOf = (tab) => ({ title: tabTitle(tab), url: urlOf(tab) }); // (by the name it was given, when it was given one)
// The folders that can take a bookmark, in the tree's order: [{ id, title, depth, path, other }] (not the archive).
function markFolders(tree) {
  const out = [];
  const tops = (tree[0] && tree[0].children) || [];
  const other = topFolder(tops, 'other');
  const archiveFolder = other && (other.children || []).find((node) => !node.url && node.title === ARCHIVE_FOLDER);
  const walk = (node, depth, path) => {
    if (node.url || node.unmodifiable || (archiveFolder && node.id === archiveFolder.id)) return;
    const title = node.title || translate('untitled');
    out.push({ id: node.id, title, depth, path: [...path, title].join(' › '), other: node === other });
    for (const child of node.children || []) walk(child, depth + 1, [...path, title]);
  };
  tops.forEach((node) => walk(node, 0, []));
  return out;
}
// `folder`: the name "New folder" starts with (a group's).
async function bookmarkDialog(pages, { folder: newName = '' } = {}) {
  if (!chrome.bookmarks) return toast(translate('dropdownNoMarks'));
  pages = pages.filter((page) => page.url && !isOwnUrl(page.url));
  if (!pages.length) return toast(translate('markCant'));
  closePops();
  const [tree, view, have] = await Promise.all([
    chrome.bookmarks.getTree(), getView().catch(() => null),
    pages.length === 1 ? chrome.bookmarks.search({ url: pages[0].url }).catch(() => []) : [],
  ]);
  if (state.done) return;
  let folders = markFolders(tree);
  if (!folders.length) return toast(translate('markError'));
  const byId = (id) => folders.find((folder) => folder.id === id);
  let selectedId = view && byId(view.markFolder) ? view.markFolder : have[0] && byId(have[0].parentId) ? have[0].parentId : (folders.find((folder) => folder.other) || folders[0]).id;
  let shown = folders;

  const form = makeElement('form', 'bookmark-form', null, 'bookmark-form');
  const title = makeElement('h3', '', pages.length === 1 ? translate('markTitle') : translate('markTitleCount', { count: pages.length }), 'dialog-title');
  title.id = 'dlg-title';
  form.append(title);
  let name = null;
  if (pages.length === 1) {
    const nameLabel = makeElement('label', 'bookmark-label', translate('markName'), 'bookmark-name-label');
    nameLabel.htmlFor = 'bookmark-name';
    name = makeElement('input', 'bookmark-input', null, 'bookmark-name');
    name.id = 'bookmark-name';
    name.value = pages[0].title || siteOf(pages[0].url);
    name.maxLength = 500;
    form.append(nameLabel, name);
  } else form.append(paragraph(translate('markPagesNote', { count: pages.length })));
  const folderLabel = makeElement('span', 'bookmark-label', translate('markFolder'), 'bookmark-folder-label');
  folderLabel.id = 'bookmark-folders-heading';
  const find = makeElement('input', 'bookmark-input', null, 'bookmark-find');
  find.type = 'search';
  find.placeholder = translate('markFind');
  find.setAttribute('aria-label', translate('markFindAria'));
  find.setAttribute('aria-controls', 'bookmark-tree');
  find.autocomplete = 'off';
  find.spellcheck = false;
  const list = makeElement('div', 'bookmark-tree', null, 'bookmark-folders');
  list.id = 'bookmark-tree';
  list.tabIndex = 0;
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-labelledby', 'bookmark-folders-heading');
  const none = makeElement('p', 'bookmark-none', translate('markNoFolder'), 'bookmark-no-folder');
  none.hidden = true;
  form.append(folderLabel, find, list, none);
  if (have.length) {
    const where = have.map((bookmark) => (byId(bookmark.parentId) || {}).path).filter(Boolean);
    if (where.length) form.append(makeElement('p', 'note', translate('markHave', { folders: where.join(', ') }), 'bookmark-have'));
  }
  // "New folder": a name box and Create, inside the chosen folder.
  const newRow = makeElement('div', 'bookmark-new', null, 'bookmark-new-row');
  newRow.hidden = true;
  const newBox = makeElement('input', 'bookmark-input', null, 'bookmark-new-name');
  newBox.placeholder = translate('markNewFolderPlaceholder');
  newBox.setAttribute('aria-label', translate('markNewFolderPlaceholder'));
  newBox.maxLength = 200;
  newBox.value = newName;
  newRow.append(newBox, button('bookmark-new-create', translate('markCreate'), 'small', () => makeFolder()));
  form.append(newRow);
  const row = makeElement('div', 'row', null, 'bookmark-buttons');
  const save = makeElement('button', 'button primary', translate('markSave'), 'bookmark-save');
  save.type = 'submit';
  row.append(button('bookmark-new', translate('markNewFolder'), 'quiet', () => { newRow.hidden = false; newBox.focus(); newBox.select(); }),
    makeElement('span', 'grow', null, 'bookmark-spacer'), button('bookmark-cancel', translate('cancel'), 'quiet', closeDialog), save);
  form.append(row);

  // The folders (only those the box finds, with their place), the chosen one marked; it follows the box's first find.
  const draw = () => {
    const query = find.value.trim().toLowerCase();
    shown = query ? folders.filter((folder) => matches(query, folder.title, folder.path)) : folders;
    if (shown.length && !shown.some((folder) => folder.id === selectedId)) selectedId = shown[0].id;
    list.replaceChildren(...shown.map((folder) => {
      const folderRow = makeElement('div', 'bookmark-row' + (folder.id === selectedId ? ' on' : ''), null, 'bookmark-folder');
      folderRow.id = 'bookmark-folder-' + folder.id;
      folderRow.setAttribute('role', 'option');
      folderRow.setAttribute('aria-selected', String(folder.id === selectedId));
      folderRow.style.setProperty('--depth', query ? 0 : folder.depth);
      const icon = makeElement('span', 'bookmark-icon', null, 'bookmark-folder-icon');
      icon.append(svgOf(ICON.folder));
      folderRow.append(icon, makeElement('span', 'bookmark-name', folder.title, 'bookmark-folder-name'));
      if (query && folder.depth) folderRow.append(makeElement('span', 'bookmark-path', folder.path, 'bookmark-folder-path'));
      folderRow.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) { selectedId = folder.id; draw(); } });
      return folderRow;
    }));
    none.hidden = shown.length > 0;
    save.disabled = !shown.length;
    if (shown.length) list.setAttribute('aria-activedescendant', 'bookmark-folder-' + selectedId); else list.removeAttribute('aria-activedescendant');
    const on = list.querySelector('.bookmark-row.on');
    if (on) on.scrollIntoView({ block: 'nearest' });
  };
  // ↑/↓ in the box or the list choose the folder above or below; Home / End in the list the first or last.
  const move = (event) => {
    const i = shown.findIndex((folder) => folder.id === selectedId);
    const inList = event.currentTarget === list;
    const j = event.key === 'ArrowDown' ? i + 1 : event.key === 'ArrowUp' ? i - 1 : inList && event.key === 'Home' ? 0 : inList && event.key === 'End' ? shown.length - 1 : null;
    if (j === null || !shown.length) return;
    event.preventDefault();
    selectedId = shown[Math.max(0, Math.min(shown.length - 1, j))].id;
    draw();
  };
  find.addEventListener('input', draw);
  find.addEventListener('keydown', move);
  list.addEventListener('keydown', move);
  newBox.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); makeFolder(); } });
  async function makeFolder() {
    const label = newBox.value.trim();
    if (!label) return newBox.focus();
    try {
      const newFolder = await chrome.bookmarks.create({ parentId: selectedId, title: label });
      folders = markFolders(await chrome.bookmarks.getTree());
      selectedId = newFolder.id;
      find.value = newBox.value = '';
      newRow.hidden = true;
      draw();
      list.focus({ preventScroll: true });
    } catch (error) { toast(translate('markFolderError'), error); }
  }
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const folder = byId(selectedId);
    if (!folder || !pointerAllowed()) return;
    save.disabled = true;
    try {
      const made = [];
      for (const page of pages) {
        const label = (name && name.value.trim()) || page.title || siteOf(page.url) || page.url;
        const there = (await chrome.bookmarks.search({ url: page.url }).catch(() => [])).find((bookmark) => bookmark.parentId === folder.id);
        if (there) { if (there.title !== label) await chrome.bookmarks.update(there.id, { title: label }); }
        else made.push((await chrome.bookmarks.create({ parentId: folder.id, title: label, url: page.url })).id);
      }
      updateView({ markFolder: folder.id }).catch(() => {});
      state.marks = null; // the search reads them again
      closeDialog();
      toast(translate('markSaved', { count: pages.length, folder: folder.title }), null, made.length ? { label: translate('undo'), run: async () => {
        for (const id of made) await chrome.bookmarks.remove(id).catch(() => {});
        state.marks = null;
        toast(translate('markUndone', { count: made.length }));
      } } : undefined);
    } catch (error) { save.disabled = false; toast(translate('markError'), error); }
  });
  showDialog('bookmark', [form]);
  draw();
  (name || find).focus({ preventScroll: true });
  if (name) name.select();
}

// ---- is capturing working? Say so when it isn't, and offer the fix.
// Chrome lets users set an extension's "Site access" to "On click", which withholds the access
// Windowful tabs needs to screenshot pages and to react to Alt+Q on them. Detect that, and say why a
// preview is missing when the screenshot itself failed.
// `detail` (Chrome's own wording, for whoever wants it) goes in the tooltip, never on screen.
function showAlert(text, label, action, detail = '') {
  elements.alertText.textContent = text;
  elements.liveAlert.textContent = text; // read out from the always-present live region (#alert itself comes and goes)
  elements.alert.title = detail;
  elements.alertButton.hidden = !label;
  elements.alertButton.onclick = label ? (event) => { event.stopPropagation(); if (pointerAllowed()) action(); } : null;
  if (label) elements.alertButton.textContent = label;
  elements.alert.hidden = false;
  setTop();
}
async function requestHostAccess() {
  asking = true;
  let ok = false;
  try { ok = await chrome.permissions.request({ origins: ['<all_urls>'] }); } catch {}
  asking = false;
  window.focus();
  if (!ok || state.done) return;
  showAlert(translate('hostThanks'));
  setTimeout(() => { if (!state.done) { elements.alert.hidden = true; elements.liveAlert.textContent = ''; render(); } }, 3500);
}
// Tabs the current view shows (window, star filter, search) that have no preview yet.
function missingPreviews() {
  return state.sections.flatMap((x) => x.entries).flatMap((entry) => (entry.kind === 'group' ? entry.tabs : entry.kind === 'tab' ? [entry.tab] : NONE)) // (not a workspace's closed tab)
    .filter((x) => !x.active && canCapture(x) && !state.previews[x.id] && !state.previewPending.has(x.id));
}
// "Capture all": a small camera with how many cards have no preview; its tooltip and label say the rest.
function updateSweepButton() {
  const count = missingPreviews().length;
  const max = LIMITS.SWEEP_MAX_TABS;
  const scoped = state.scope !== 'all' || state.starOnly || state.query;
  elements.sweepButton.hidden = !state.hostAllowed || count === 0 || isLite();
  const label = count > max ? translate('sweepFirst', { count, max }) : translate(scoped ? 'sweepThese' : 'sweepAll', { count });
  elements.sweepText.textContent = String(count);
  elements.sweepButton.setAttribute('aria-label', label);
  elements.sweepButton.title = label + '\n' + translate(scoped ? 'sweepTitleThese' : 'sweepTitleAll') + (count > max ? ' ' + translate('sweepTitleMaximum', { max }) : '') + ' ' + translate('sweepTitleOne');
}
// Chrome's error text for a failed screenshot, in plain words (null = not worth mentioning).
function plainCaptureError(message) {
  const text = String(message || '');
  if (/MAX_CAPTURE|quota|per second/i.test(text)) return null; // we just went too fast: it retries by itself
  if (/invoked|activeTab|permission|host/i.test(text)) return { text: translate('captureErrorHost'), fix: true };
  if (/chrome:|extensions gallery|cannot access/i.test(text)) return { text: translate('captureErrorPage') };
  return { text: translate('captureErrorOther') };
}
const ICON_TIPS = 3; // times the toolbar-icon tip shows (prefs.iconTips counts them)
async function healthCheck() {
  try { state.hostAllowed = await chrome.permissions.contains({ origins: ['<all_urls>'] }); } catch { state.hostAllowed = true; }
  // Alt+Q itself can be left unassigned by Chrome (another app or extension owns it): say so, with the fix.
  let shortcut = 'assigned';
  try { const command = (await chrome.commands.getAll()).find((x) => x.name === 'open-switcher'); if (command && !command.shortcut) shortcut = 'missing'; } catch {}
  if (shortcut === 'missing') return showAlert(translate('shortcutMissing'), translate('settingsShortcut'), openShortcutSettings);
  // Opened with the toolbar icon: the tip about Alt+Q, the first few times only (it has made its point by then). Not from its
  // right-click menu to show something (LAUNCH_SHOWS): the tip would take the place of what that says.
  if (CONTEXT.via === 'icon' && !CONTEXT.show && preference('iconTips') < ICON_TIPS) {
    toast(translate('iconTip', { key: IS_MAC ? 'Option+Q' : 'Alt+Q' }));
    const iconTips = preference('iconTips') + 1;
    state.preferences = { ...(state.preferences || PREFERENCES_FALLBACK), iconTips };
    updatePreferences({ iconTips }).catch(() => {});
  }
  if (!state.hostAllowed) showAlert(translate('hostBlocked'), translate('hostAllow'), requestHostAccess, translate('hostBlockedTip'));
  else {
    const currentEntry = state.entries.find((entry) => entry.kind === 'tab' && entry.tab.id === CONTEXT.sourceTab);
    if (currentEntry && !currentEntry.preview && showsShots() && /^https?:/.test(urlOf(currentEntry.tab))) { // (why screenshots fail: only while they show)
      const note = await getCaptureNote().catch(() => null);
      const say = note && note.stage === 'error' && Date.now() - note.t < 120000 ? plainCaptureError(note.message) : null;
      if (say) showAlert(say.text, say.fix ? translate('hostAllow') : '', requestHostAccess, `${note.host || translate('thisPage')}: ${note.message}`);
    }
  }
  updateSweepButton();
}

// ---- the theme (Settings): html.light switches the colours (switcher.css). "System" (the default) follows the
// OS and changes with it.
const lightMediaQuery = matchMedia('(prefers-color-scheme: light)');
let themePreference = 'system';
// Lite mode on the page: html.lite turns off the animations and the shadows (switcher.css).
function applyLite(on = isLite()) { document.documentElement.classList.toggle('lite', on); }
// The dark ones are html as it is, or with html.theme-<name> (midnight, ocean, forest, contrast: their own surfaces); light
// and paper are html.light (paper with html.theme-paper's warmer paper).
const LIGHT_THEMES = ['light', 'paper'];
function applyTheme(value) {
  themePreference = THEMES.includes(value) ? value : 'system';
  document.documentElement.classList.toggle('light', LIGHT_THEMES.includes(themePreference) || (themePreference === 'system' && lightMediaQuery.matches));
  for (const theme of THEMES) document.documentElement.classList.toggle('theme-' + theme, theme === themePreference && !['system', 'dark', 'light'].includes(theme));
}
// Settings -> Appearance -> Animations off: html.still, nothing moves or fades (switcher.css).
const applyMotion = (on = preference('animations') !== false) => document.documentElement.classList.toggle('still', !on);
// Settings -> Cards -> the numbers 1-9 on the first cards: html.no-numbers hides them (Alt+1-9 still work).
const applyNumbers = (on = preference('showNumbers') !== false) => document.documentElement.classList.toggle('no-numbers', !on);
// Settings -> Cards, what is only a look (switcher.css): the buttons always shown, the pictures short, less room in and between
// the cards, smaller or larger text, sleeping tabs not dimmed.
function applyCardLook(preferences = state.preferences || PREFERENCES_FALLBACK) {
  document.documentElement.classList.toggle('buttons-always', preferences.cardButtons === 'always');
  document.documentElement.classList.toggle('pictures-short', preferences.pictureHeight === 'short');
  document.documentElement.classList.toggle('spacing-compact', preferences.cardSpacing === 'compact');
  document.documentElement.classList.toggle('text-small', preferences.textSize === 'small');
  document.documentElement.classList.toggle('text-large', preferences.textSize === 'large');
  document.documentElement.classList.toggle('asleep-undimmed', preferences.dimAsleep === false);
}
lightMediaQuery.addEventListener('change', () => applyTheme(themePreference));
// Settings -> Theme (or the palette): apply and keep.
function setTheme(value) {
  applyTheme(value);
  state.preferences = { ...(state.preferences || PREFERENCES_FALLBACK), theme: themePreference };
  updatePreferences({ theme: themePreference }).catch(() => {});
}
// Settings -> Title lines: two lines of title on the default-size cards (html.lines2), else one.
function applyLines() {
  document.documentElement.classList.toggle('lines2', preference('titleLines') === 2);
}
// The search box says what it searches (Settings can leave out history and bookmarks).
function searchPlaceholder() {
  const includeHistory = preference('searchHistory'), marks = preference('searchBookmarks');
  elements.search.placeholder = translate(includeHistory && marks ? 'searchPlaceholder' : includeHistory ? 'searchPlaceholderNoMarks' : marks ? 'searchPlaceholderNoHistory' : 'searchPlaceholderTabs');
}

// ---- Settings (the gear at the left of the header): a dialog over the switcher, which is inert meanwhile. A header
// (the title, its ×), the categories as tabs down the left (a row above the content in a narrow window) and the
// chosen category's controls, which scroll inside. The last category opened is remembered (view.settingsTab).
// Esc, ×, a click on the dimmed backdrop or the gear again (openSettings while open) close it; the focus goes back
// to the gear. Every control saves at once (prefs); a new language redraws it open, on the same category.
const SETTINGS_CATEGORIES = [ // the ids are utils/store.js SETTINGS_TABS
  { id: 'look', label: 'settingsGroupLook', icon: 'brush' }, { id: 'cards', label: 'settingsGroupCards', icon: 'cards' },
  { id: 'search', label: 'settingsGroupSearch', icon: 'zoom' }, { id: 'palette', label: 'keysGroupPalette', icon: 'bolt' }, { id: 'behave', label: 'settingsGroupBehave', icon: 'gear' },
  { id: 'workspaces', label: 'settingsGroupWorkspaces', icon: 'windows' }, { id: 'keys', label: 'settingsGroupKeys', icon: 'keyboard' },
];
// Windowful tabs' commands (manifest.json), as Settings -> Shortcuts lists them; `key`: the letter the in-page
// fallback (hotkey.js) answers to with Alt when Chrome has no shortcut for the command.
const COMMANDS = [
  { name: 'open-switcher', label: 'settingsKeyPrevious', description: 'commandOpen', key: 'Q' },
  { name: 'open-switcher-reverse', label: 'settingsKeyNext', description: 'commandReverse', key: 'W' },
  { name: 'open-switcher-stay', label: 'settingsKeyStay', description: 'commandStay', key: 'E' },
  { name: 'open-palette', label: 'settingsKeyPalette', description: 'commandPalette', key: 'R' },
  { name: 'highlight-selection', label: 'menuHighlight', description: 'commandHighlight', key: IS_MAC ? '⇧H' : 'Shift+H' },
  { name: 'highlights-panel', label: 'menuHighlightsPanel', description: 'commandHighlightsPanel', key: IS_MAC ? '⇧L' : 'Shift+L' },
];
// Settings -> Cards -> Card style: what each one sets at once (any other mix is "Custom").
const CARD_STYLES = {
  rich: { cardPicture: 'shot', cardButtons: 'hover', showTags: true }, // screenshots, every button on hover, the tags
  simple: { cardPicture: 'icon', cardButtons: 'close', showTags: true }, // the site's icon, only ×
  plain: { cardPicture: 'none', cardButtons: 'none', showTags: false }, // the title row alone
};
const SETTINGS_NARROW_WIDTH = 640; // below this the categories are a row of tabs above the content
let settingsTab = 'look';
let settingsAnchor = null; // what opened Settings: it gets the focus back
const settingsOpen = () => !!document.querySelector('#app > .settings-back');

async function openSettings(anchor = elements.menuButton, redraw = false) {
  if (settingsOpen() && !redraw) return closeSettings();
  closeDrawer(false);
  closePops();
  const [stored, view] = await Promise.all([getPreferences().catch(() => ({})), redraw ? null : getView().catch(() => null)]);
  if (state.done || (settingsOpen() && !redraw)) return; // (a second click while the first was still reading)
  if (view) settingsTab = view.settingsTab;
  settingsAnchor = anchor;
  const preferences = { ...PREFERENCES_FALLBACK, startup: false, accent: ACCENTS[0], ...stored };
  const panel = makeElement('div', 'settings-panel', null, 'settings');
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true'); // Tab stays in it (keepFocusIn) until it closes
  panel.setAttribute('aria-labelledby', 'settings-heading');
  const title = makeElement('h2', '', translate('settings'), 'settings-title');
  title.id = 'settings-heading';
  const x = makeElement('button', 'settings-close', null, 'settings-close');
  x.type = 'button';
  x.title = translate('settingsClose') + ' (Esc)';
  x.setAttribute('aria-label', translate('settingsClose'));
  x.append(svgOf(ICON.close));
  x.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) closeSettings(); });
  const head = makeElement('div', 'settings-head', null, 'settings-header');
  head.append(title, x);
  const tabs = makeElement('div', 'settings-tabs', null, 'settings-tabs');
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', translate('settingsCategoriesAria'));
  tabs.addEventListener('keydown', settingsTabKey);
  const body = makeElement('div', 'settings-body', null, 'settings-body');
  const panes = settingsPanes(preferences, anchor);
  for (const { id, label, icon } of SETTINGS_CATEGORIES) {
    const tab = makeElement('button', 'settings-tab', null, 'settings-tab-' + id);
    tab.type = 'button';
    tab.id = 'set-tab-' + id;
    tab.dataset.cat = id;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', 'set-pane-' + id);
    const iconElement = makeElement('span', 'settings-icon', null, 'settings-tab-icon');
    iconElement.append(svgOf(ICON[icon]));
    tab.append(iconElement, makeElement('span', '', translate(label), 'settings-tab-label'));
    tab.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) settingsSelect(id); });
    tabs.append(tab);
    const pane = panes[id];
    pane.id = 'set-pane-' + id;
    pane.setAttribute('role', 'tabpanel');
    pane.setAttribute('aria-labelledby', tab.id);
    body.append(pane);
  }
  panel.append(head, tabs, body);
  const back = makeElement('div', 'settings-back', null, 'settings-backdrop');
  back.append(panel);
  // A click on the backdrop closes it when the press began there too: not a text selection dragged out of the
  // panel, nor the press that only closed a select's open list (this listener runs before the list's own).
  let downOnBack = false;
  back.onDown = (event) => { downOnBack = event.target === back && !document.querySelector('.menu'); };
  back.addEventListener('click', (event) => { event.stopPropagation(); if (event.target === back && downOnBack && pointerAllowed()) closeSettings(); });
  // Back from Chrome's shortcuts page (perhaps in another window): show the keys as they are now.
  back.onFocus = () => { if (back.isConnected) settingsCommands(); };
  const old = document.querySelector('#app > .settings-back');
  const mark = old && settingsFocusMark(old);
  if (old) { settingsDetach(old); old.replaceWith(back); } else elements.app.append(back);
  document.addEventListener('mousedown', back.onDown, true);
  window.addEventListener('focus', back.onFocus);
  settingsLayout();
  settingsSelect(settingsTab, { focus: !redraw, save: false });
  updateInert();
  settingsCommands();
  // Drawn again (a new language, a workspace made or deleted...), the focus that was in it: where it was (the language, the
  // button pressed: the same control again), else on the category shown; never on one hidden, nor behind Settings. (What a
  // change is about may take it on from there: a new workspace's name...) Focus elsewhere (a dialog over it) stays there.
  const lost = !document.activeElement || document.activeElement === document.body;
  if (redraw && lost) (settingsFocusFind(back, mark) || back.querySelector('.settings-tab[aria-selected="true"]')).focus({ preventScroll: true });
}
// The focused control of Settings (`back`), as its test id and its place among those with the same one, or null.
function settingsFocusMark(back) {
  const focused = back.contains(document.activeElement) ? document.activeElement : null;
  if (!focused || !focused.dataset.testid) return null;
  return { testid: focused.dataset.testid, nth: [...back.querySelectorAll(`[data-testid="${focused.dataset.testid}"]`)].indexOf(focused) };
}
// ...that control, in `root` drawn anew: when it is still there to take the focus (shown, not disabled), else null.
function settingsFocusFind(root, mark) {
  const same = mark ? [...root.querySelectorAll(`[data-testid="${mark.testid}"]`)] : [];
  const found = same[Math.min(mark ? mark.nth : 0, same.length - 1)];
  return found && found.tabIndex >= 0 && !found.disabled && !found.closest('[hidden]') ? found : null;
}
function settingsDetach(back) {
  document.removeEventListener('mousedown', back.onDown, true);
  window.removeEventListener('focus', back.onFocus);
}
function closeSettings() {
  const back = document.querySelector('#app > .settings-back');
  if (!back) return;
  if (editorSaves.size) saveEditorsNow();
  settingsDetach(back);
  document.querySelectorAll('.menu').forEach((menuElement) => menuElement.close()); // a select's list
  back.remove();
  updateInert();
  viewBack(settingsAnchor).focus({ preventScroll: true });
}

// Show one category: its tab selected (the only one Tab reaches, as in any tab list), its panel shown.
function settingsSelect(id, { focus = true, save = true } = {}) {
  if (!SETTINGS_CATEGORIES.some((category) => category.id === id)) id = 'look';
  settingsTab = id;
  for (const tab of document.querySelectorAll('.settings-back .settings-tab')) {
    const on = tab.dataset.cat === id;
    tab.setAttribute('aria-selected', String(on));
    tab.tabIndex = on ? 0 : -1;
    const pane = byId(tab.getAttribute('aria-controls'));
    if (pane) pane.hidden = !on;
    if (on && focus) tab.focus({ preventScroll: true });
  }
  const body = document.querySelector('.settings-back .settings-body');
  if (body) body.scrollTop = 0;
  if (save) updateView({ settingsTab: id }).catch(() => {});
}
// The tab list's keys: ↑/↓ (and ←/→ when the tabs are a row), Home and End move and show at once.
function settingsTabKey(event) {
  const list = event.currentTarget;
  const tabs = [...list.querySelectorAll('.settings-tab')];
  const i = tabs.indexOf(document.activeElement);
  if (i < 0 || event.altKey || event.ctrlKey || event.metaKey) return;
  const across = list.getAttribute('aria-orientation') === 'horizontal';
  const key = event.key, count = tabs.length;
  const side = across && (key === 'ArrowRight' || key === 'ArrowLeft') ? ahead(key) : 0;
  const j = key === 'ArrowDown' || side > 0 ? (i + 1) % count
    : key === 'ArrowUp' || side < 0 ? (i - 1 + count) % count
    : key === 'Home' ? 0 : key === 'End' ? count - 1 : -1;
  if (j < 0) return;
  event.preventDefault();
  settingsSelect(tabs[j].dataset.cat);
}
// A narrow window: the categories become a row of tabs above the content (switcher.css .settings-panel.narrow).
function settingsLayout(width = window.innerWidth) {
  const panel = document.querySelector('.settings-back .settings-panel');
  if (!panel) return;
  const narrow = width < SETTINGS_NARROW_WIDTH;
  panel.classList.toggle('narrow', narrow);
  panel.querySelector('.settings-tabs').setAttribute('aria-orientation', narrow ? 'horizontal' : 'vertical');
}
// While Settings is open it has the keyboard: Esc closes it (an open select list closes itself first), and every
// other key belongs to the focused control, never to the switcher behind.
function settingsKey(event) {
  if (event.target instanceof Element && event.target.closest('.menu')) return;
  if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeSettings(); }
}

// The categories' contents: { look, cards, search, behave, keys }, each a panel of controls that save themselves.
function settingsPanes(preferences, anchor) {
  const pane = (id, ...nodes) => { const paneElement = makeElement('div', 'settings-pane', null, 'settings-panel-' + id); paneElement.append(...nodes); return paneElement; };
  const fine = (text, testid) => makeElement('p', 'popover-fine-print', text, testid);
  // A part of a category, under its heading.
  const section = (testid, title, ...nodes) => {
    const box = makeElement('section', 'settings-section', null, testid);
    const heading = makeElement('h3', '', title, testid + '-title');
    heading.id = testid;
    box.setAttribute('aria-labelledby', heading.id);
    box.append(heading, ...nodes);
    return box;
  };
  // A labelled control; a <select> gets its themed list.
  const field = (label, testid, control) => {
    const fieldElement = makeElement('div', 'settings-field', null, 'settings-field');
    const labelElement = makeElement('label', '', label, testid);
    fieldElement.append(labelElement, control);
    if (control.tagName === 'SELECT') {
      const { button: themed } = fancySelect(control, { inPop: true });
      themed.id = 'set-' + testid + '-button';
      labelElement.htmlFor = themed.id;
    } else { labelElement.id = 'set-' + testid; control.setAttribute('aria-labelledby', labelElement.id); } // (the accent colours: a group)
    return fieldElement;
  };
  const select = (testid, label, options, chosen) => {
    const selectElement = makeElement('select', '', null, 'settings-' + testid);
    selectElement.setAttribute('aria-label', label);
    for (const [value, text] of options) { const option = makeElement('option', '', text, 'settings-' + testid + '-' + value); option.value = value; if (value === chosen) option.selected = true; selectElement.append(option); }
    return selectElement;
  };
  const lang = select('language', translate('settingsLanguage'), [['auto', translate('settingsLanguageAuto')], ['en', 'English'], ['el', 'Ελληνικά'], ['de', 'Deutsch'], ['it', 'Italiano'], ['fr', 'Français'], ['es', 'Español'], ['ru', 'Русский'], ['ar', 'العربية'], ['he', 'עברית'], ['ro', 'Română']], preferences.lang);
  lang.id = 'set-lang';
  lang.addEventListener('change', async () => {
    await updatePreferences({ lang: lang.value }).catch(() => {});
    setLang(lang.value);
    await languageLoaded();
    localizePage();
    render();
    openSettings(anchor, true); // redraw it in the new language, on the same category
  });
  // A switch that saves itself (prefs[key]), then `then` shows the change.
  const check = (key, label, testid, then) => {
    const box = makeElement('input', '', null, 'settings-' + testid);
    box.type = 'checkbox';
    box.checked = !!preferences[key];
    box.addEventListener('change', async () => {
      await updatePreferences({ [key]: box.checked }).catch(() => {});
      state.preferences = { ...(state.preferences || PREFERENCES_FALLBACK), [key]: box.checked };
      if (then && !state.done) await then();
    });
    const labelElement = makeElement('label', 'check', label, 'settings-' + testid + '-label');
    labelElement.prepend(box);
    return labelElement;
  };
  const shows = (key, label, testid) => check(key, label, testid, () => refresh());
  const searches = (key, label, testid) => check(key, label, testid, () => { searchPlaceholder(); if (state.query.trim()) renderDropdown(); });
  // Accent colour: a few ready-made ones, and any colour from Chrome's picker (the last circle).
  const accents = makeElement('div', 'accents', null, 'settings-accents');
  accents.setAttribute('role', 'radiogroup');
  accents.setAttribute('aria-label', translate('settingsAccent'));
  const custom = makeElement('input', 'custom', null, 'settings-accent-custom');
  const pickAccent = (color, save = true) => {
    const now = applyAccent(color);
    const swatches = [...accents.querySelectorAll('.swatch')];
    swatches.forEach((swatch) => swatch.setAttribute('aria-checked', String(swatch.dataset.c === now)));
    // One Tab stop, as a group of radio buttons: the chosen colour (the first while the custom one is chosen).
    swatches.forEach((swatch, i) => { swatch.tabIndex = swatch.dataset.c === now || (!ACCENTS.includes(now) && i === 0) ? 0 : -1; });
    custom.classList.toggle('on', !ACCENTS.includes(now));
    if (save) updatePreferences({ accent: now }).catch(() => {});
  };
  ACCENTS.forEach((color, i) => {
    const swatch = makeElement('button', 'swatch', null, 'settings-accent');
    swatch.type = 'button';
    swatch.dataset.c = color;
    swatch.setAttribute('role', 'radio');
    swatch.setAttribute('aria-label', translate('settingsAccentName', { color: ACCENT_NAMES[i] }));
    swatch.title = swatch.getAttribute('aria-label');
    swatch.style.setProperty('--swatch-color', color);
    swatch.addEventListener('click', (event) => { event.stopPropagation(); pickAccent(color); });
    accents.append(swatch);
  });
  // ← → ↑ ↓ choose the colour before or after (round), Home / End the first or the last, as in any group of radio buttons.
  accents.addEventListener('keydown', (event) => {
    const swatches = [...accents.querySelectorAll('.swatch')];
    const at = swatches.indexOf(event.target);
    if (at < 0) return;
    const step = event.key === 'ArrowRight' || event.key === 'ArrowLeft' ? ahead(event.key) : event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    const to = event.key === 'Home' ? 0 : event.key === 'End' ? swatches.length - 1 : step ? (at + step + swatches.length) % swatches.length : -1;
    if (to < 0) return;
    event.preventDefault();
    event.stopPropagation();
    pickAccent(swatches[to].dataset.c);
    swatches[to].focus();
  });
  custom.type = 'color';
  custom.value = preferences.accent.toLowerCase();
  custom.title = translate('settingsAccentCustom');
  custom.setAttribute('aria-label', translate('settingsAccentCustom'));
  // Chrome's colour picker takes the focus for a moment: that is not the user leaving Windowful tabs.
  custom.addEventListener('click', () => { asking = true; });
  custom.addEventListener('input', () => pickAccent(custom.value, false)); // try it live...
  custom.addEventListener('change', () => { asking = false; pickAccent(custom.value); window.focus(); }); // ...keep it when chosen
  accents.append(custom);
  pickAccent(preferences.accent, false);
  const theme = select('theme', translate('settingsTheme'), [['system', translate('settingsThemeSystem')], ['dark', translate('settingsThemeDark')], ['light', translate('settingsThemeLight')],
    ['midnight', translate('settingsThemeMidnight')], ['ocean', translate('settingsThemeOcean')], ['forest', translate('settingsThemeForest')], ['paper', translate('settingsThemePaper')], ['contrast', translate('settingsThemeContrast')]], preferences.theme);
  theme.addEventListener('change', () => setTheme(theme.value));
  const size = select('card-size', translate('settingsSize'), [['default', translate('settingsSizeDefault')], ['small', translate('settingsSizeSmall')], ['large', translate('settingsSizeLarge')], ['list', translate('settingsSizeList')]], preferences.cardSize);
  size.addEventListener('change', () => {
    state.cardSize = size.value;
    updatePreferences({ cardSize: size.value }).catch(() => {});
    refresh();
  });
  const lines = select('title-lines', translate('settingsLines'), [['2', translate('settingsLines2')], ['1', translate('settingsLines1')]], String(preferences.titleLines));
  lines.addEventListener('change', () => {
    const titleLines = Number(lines.value);
    state.preferences = { ...(state.preferences || PREFERENCES_FALLBACK), titleLines };
    updatePreferences({ titleLines }).catch(() => {});
    applyLines();
    relayout();
  });
  // Settings -> Cards: how each card looks. A change saves itself and draws the cards again with it (the screenshots are read
  // again when they come back); "Card style" follows: Rich, Simple or Plain set the picture, the buttons and the tags at once,
  // and any other mix of them is Custom (said, not chosen).
  const cardControls = {}; // pref -> its control (a <select>, or a switch's box), for the style to set them
  const styleOf = () => Object.keys(CARD_STYLES).find((name) => Object.entries(CARD_STYLES[name]).every(([key, value]) => preference(key) === value)) || 'custom';
  const cardStyle = select('card-style', translate('settingsCardStyle'), [...Object.keys(CARD_STYLES), 'custom'].map((value) => [value, translate('settingsCardStyleName', { style: value })]), styleOf());
  cardStyle.lastChild.disabled = true; // (Custom)
  const syncCards = () => {
    for (const [key, control] of Object.entries(cardControls)) {
      if (control.type === 'checkbox') control.checked = !!preference(key);
      else { control.value = preference(key); if (control._fancy) control._fancy.sync(); }
    }
    cardStyle.value = styleOf();
    if (cardStyle._fancy) cardStyle._fancy.sync();
  };
  const showCards = async (hadShots) => {
    syncCards();
    if (state.done) return;
    applyCardLook();
    if (!hadShots && showsShots()) await reload(); else refresh(); // (the screenshots back: read them)
  };
  const setCards = async (patch) => {
    const hadShots = showsShots();
    state.preferences = { ...(state.preferences || PREFERENCES_FALLBACK), ...patch };
    await updatePreferences(patch).catch(() => {});
    await showCards(hadShots);
  };
  cardStyle.addEventListener('change', () => { if (CARD_STYLES[cardStyle.value]) setCards(CARD_STYLES[cardStyle.value]); });
  const cardChoice = (key, testid, label, choices, text) => {
    const control = cardControls[key] = select(testid, label, choices.map((value) => [value, text(value)]), preferences[key]);
    control.addEventListener('change', () => setCards({ [key]: control.value }));
    return field(label, 'settings-' + testid + '-label', control);
  };
  const cardCheck = (key, label, testid) => {
    const labelElement = check(key, label, testid, () => showCards(showsShots())); // (a switch: the pictures stay as they are)
    cardControls[key] = labelElement.querySelector('input');
    return labelElement;
  };
  // Settings -> Behaviour: put tabs not used for a while to sleep, or into the archive (the background does it: TIDY_ALARM).
  const duration = (minutes) => (!minutes ? translate('settingsNever') : minutes < 1440 ? translate('settingsAfterHours', { count: minutes / 60 }) : translate('settingsAfterDays', { count: minutes / 1440 }));
  const numberSetting = (key, testid, label, values, text) => {
    const control = select(testid, label, values.map((value) => [String(value), text(value)]), String(preferences[key]));
    control.addEventListener('change', async () => {
      const value = Number(control.value);
      state.preferences = { ...(state.preferences || PREFERENCES_FALLBACK), [key]: value };
      await updatePreferences({ [key]: value }).catch(() => {});
    });
    return control;
  };
  const autoSleep = numberSetting('autoSleep', 'auto-sleep', translate('settingsAutoSleep'), AUTO_SLEEP_MINUTES, duration);
  const autoArchive = numberSetting('autoArchive', 'auto-archive', translate('settingsAutoArchive'), AUTO_ARCHIVE_DAYS, (days) => duration(days * 1440));
  // How many results the search's list shows at once (Settings -> Search).
  const searchLimit = select('search-limit', translate('settingsSearchLimit'), SEARCH_LIMITS.map((count) => [String(count), new Intl.NumberFormat(uiLang()).format(count)]), String(preferences.searchLimit));
  searchLimit.addEventListener('change', async () => {
    const value = Number(searchLimit.value);
    state.preferences = { ...(state.preferences || PREFERENCES_FALLBACK), searchLimit: value };
    await updatePreferences({ searchLimit: value }).catch(() => {});
    if (state.query.trim()) renderDropdown();
  });
  // Shortcuts: Chrome's (filled in by settingsCommands), then the keys inside Windowful tabs, as the ⓘ card has them.
  const chromeH = makeElement('h3', '', translate('settingsKeysChrome'), 'settings-keys-chrome-title');
  chromeH.id = 'settings-keys-chrome';
  const chromeHead = makeElement('div', 'settings-section-head', null, 'settings-keys-chrome-header');
  chromeHead.append(chromeH, button('settings-keys-change-all', translate('settingsKeysChangeAll'), 'small', openShortcutSettings));
  const commandList = makeElement('ul', 'command-list', null, 'settings-command-list');
  commandList.setAttribute('aria-labelledby', 'settings-keys-chrome');
  const chromeSection = makeElement('section', 'settings-section', null, 'settings-keys-chrome');
  chromeSection.setAttribute('aria-labelledby', 'settings-keys-chrome');
  chromeSection.append(chromeHead, fine(translate('settingsKeysChromeNote'), 'settings-keys-chrome-note'), commandList);
  const insideH = makeElement('h3', '', translate('settingsKeysInside'), 'settings-keys-inside-title');
  insideH.id = 'settings-keys-inside';
  const inside = makeElement('section', 'settings-section', null, 'settings-keys-inside');
  inside.setAttribute('aria-labelledby', 'settings-keys-inside');
  inside.append(insideH, ...shortcutSections('skg-'));
  return {
    look: pane('look', field(translate('settingsLanguage'), 'settings-language-label', lang), field(translate('settingsTheme'), 'settings-theme-label', theme),
      field(translate('settingsAccent'), 'settings-accent-label', accents),
      check('animations', translate('settingsAnimations'), 'animations', () => applyMotion()), fine(translate('settingsAnimationsNote'), 'settings-animations-note'),
      check('showPlayer', translate('settingsShowPlayer'), 'show-player', () => renderPlayer())),
    // Cards: their style at the top, then their size, what they show, their buttons, and which cards show at all.
    cards: pane('cards', field(translate('settingsCardStyle'), 'settings-card-style-label', cardStyle), fine(translate('settingsCardStyleNote'), 'settings-card-style-note'),
      section('settings-cards-size', translate('settingsCardsSize'), field(translate('settingsSize'), 'settings-card-size-label', size),
        cardChoice('pictureHeight', 'picture-height', translate('settingsPictureHeight'), PICTURE_HEIGHT_CHOICES, (value) => translate('settingsPictureHeightName', { height: value })),
        cardChoice('cardSpacing', 'card-spacing', translate('settingsCardSpacing'), CARD_SPACING_CHOICES, (value) => translate('settingsCardSpacingName', { spacing: value })),
        cardChoice('textSize', 'text-size', translate('settingsTextSize'), TEXT_SIZE_CHOICES, (value) => translate('settingsTextSizeName', { size: value })),
        field(translate('settingsLines'), 'settings-title-lines-label', lines)),
      section('settings-cards-shows', translate('settingsCardsShows'),
        cardChoice('cardPicture', 'card-picture', translate('settingsCardPicture'), CARD_PICTURE_CHOICES, (value) => translate('settingsCardPictureName', { picture: value })),
        check('lite', translate('settingsLite'), 'lite', async () => { applyLite(); await reload(); }), fine(translate('settingsLiteNote'), 'settings-lite-note'),
        cardChoice('showHost', 'show-host', translate('settingsShowHost'), SHOW_HOST_CHOICES, (value) => translate('settingsShowHostName', { choice: value })),
        cardCheck('showFavicons', translate('settingsShowFavicons'), 'show-favicons'),
        cardCheck('showTags', translate('settingsShowTags'), 'show-tags'), fine(translate('settingsShowTagsNote'), 'settings-show-tags-note'),
        shows('showSiteTags', translate('settingsShowSiteTags'), 'show-site-tags'), fine(translate('settingsShowSiteTagsNote'), 'settings-show-site-tags-note'),
        shows('showAge', translate('settingsShowAge'), 'show-age'),
        cardCheck('showUsedTime', translate('settingsShowUsedTime'), 'show-used-time'), fine(translate('settingsShowUsedTimeNote'), 'settings-show-used-time-note'),
        shows('markUpdated', translate('settingsMarkUpdated'), 'mark-updated'), fine(translate('settingsMarkUpdatedNote'), 'settings-mark-updated-note'),
        shows('markUnseen', translate('settingsMarkUnseen'), 'mark-unseen'), fine(translate('settingsMarkUnseenNote'), 'settings-mark-unseen-note'),
        cardCheck('showNotePreview', translate('settingsShowNotePreview'), 'show-note-preview'),
        cardCheck('showGroupEdge', translate('settingsShowGroupEdge'), 'show-group-edge'),
        cardCheck('dimAsleep', translate('settingsDimAsleep'), 'dim-asleep'), fine(translate('settingsDimAsleepNote'), 'settings-dim-asleep-note'),
        check('showNumbers', translate('settingsShowNumbers'), 'show-numbers', () => applyNumbers())),
      section('settings-cards-buttons', translate('settingsCardsButtons'),
        cardChoice('cardButtons', 'card-buttons', translate('settingsCardButtons'), CARD_BUTTON_CHOICES, (value) => translate('settingsCardButtonsName', { buttons: value })),
        fine(translate('settingsCardButtonsNote', { key: 'Shift+F10' }), 'settings-card-buttons-note')),
      section('settings-cards-lists', translate('settingsCardsLists'),
        check('pinnedFirst', translate('settingsPinnedFirst'), 'pinned-first', () => refresh()),
        shows('showClosed', translate('settingsShowClosed'), 'show-closed'), shows('showSnoozed', translate('settingsShowSnoozed'), 'show-snoozed'),
        shows('showWindowList', translate('settingsShowWindowList'), 'show-window-list'),
        // Off: out of the group view too, for good (turned on again later, it doesn't jump back into a group).
        check('showGroups', translate('settingsShowGroups'), 'show-groups', async () => { if (state.group !== null) { state.group = null; await setGroup(null).catch(() => {}); } refresh(); }),
        fine(translate('settingsShowGroupsNote'), 'settings-show-groups-note'),
        check('groupWrap', translate('settingsGroupWrap'), 'group-wrap'), fine(translate('settingsGroupWrapNote'), 'settings-group-wrap-note'),
        check('allWindows', translate('settingsAllWindows'), 'all-windows', async () => { state.scope = 'all'; await reload(); }), fine(translate('settingsAllWindowsNote'), 'settings-all-windows-note'))),
    search: pane('search', searches('searchPages', translate('settingsSearchPages'), 'search-pages'), fine(translate('settingsSearchPagesNote'), 'settings-search-pages-note'),
      searches('searchHistory', translate('settingsSearchHistory'), 'search-history'), searches('searchBookmarks', translate('settingsSearchBookmarks'), 'search-bookmarks'),
      searches('searchArchive', translate('settingsSearchArchive'), 'search-archive'), searches('searchClosed', translate('settingsSearchClosed'), 'search-closed'),
      field(translate('settingsSearchLimit'), 'settings-search-limit-label', searchLimit), fine(translate('settingsSearchOperators'), 'settings-search-operators-note'),
      check('learnSearch', translate('settingsLearnSearch'), 'learn-search', () => { state.choices = null; }), fine(translate('settingsLearnSearchNote'), 'settings-learn-search-note'),
      button('settings-forget-choices', translate('settingsForgetChoices'), 'settings-button', async () => { await clearChoices().catch(() => {}); state.choices = null; toast(translate('settingsForgotChoices')); })),
    behave: pane('behave', check('ownWindow', translate('settingsOwnWindow'), 'own-window'), fine(translate('settingsOwnWindowNote'), 'settings-own-window-note'),
      field(translate('settingsAutoSleep'), 'settings-auto-sleep-label', autoSleep), field(translate('settingsAutoArchive'), 'settings-auto-archive-label', autoArchive), fine(translate('settingsAutoTidyNote'), 'settings-auto-tidy-note'),
      check('noDuplicates', translate('settingsNoDuplicates'), 'no-duplicates'), fine(translate('settingsNoDuplicatesNote'), 'settings-no-duplicates-note'),
      check('browserMenus', translate('settingsBrowserMenus'), 'browser-menus'), fine(translate('settingsBrowserMenusNote'), 'settings-browser-menus-note'),
      check('highlightToolbar', translate('settingsHighlightToolbar'), 'highlight-toolbar'), fine(translate('settingsHighlightToolbarNote', { alt: IS_MAC ? '⌥' : 'Alt' }), 'settings-highlight-toolbar-note'),
      check('startup', translate('settingsStartup'), 'startup'), fine(translate('settingsStartupNote'), 'settings-startup-note'),
      button('settings-tour', translate('settingsTour'), 'settings-button', () => { closeSettings(); tourStep(0); })),
    workspaces: pane('workspaces', ...workspaceSettings(preferences, { select, field, check, fine, section })),
    palette: pane('palette', ...paletteSettings(preferences, { select, field, check, fine, section })),
    keys: pane('keys', check('pageKeys', translate('settingsPageKeys'), 'page-keys'), fine(translate('settingsPageKeysNote'), 'settings-page-keys-note'), chromeSection, inside),
  };
}

// Settings -> Command palette: how it looks, what it lists, and your own pins and shortcuts (set from a row's menu).
function paletteSettings(preferences, { select, field, check, fine, section }) {
  const choice = (key, testid, label, choices, text) => {
    const control = select(testid, label, choices.map((value) => [value, text(value)]), preferences[key]);
    control.addEventListener('change', () => setPalettePreferences({ [key]: control.value }));
    return field(label, 'settings-' + testid + '-label', control);
  };
  const look = section('settings-palette-look', translate('settingsPaletteLook'),
    choice('paletteTheme', 'palette-theme', translate('settingsPaletteTheme'), PALETTE_THEME_CHOICES, (theme) => translate('settingsPaletteThemeName', { theme })),
    choice('palettePosition', 'palette-position', translate('settingsPalettePosition'), PALETTE_POSITION_CHOICES, (position) => translate('settingsPalettePositionName', { position })),
    choice('paletteWidth', 'palette-width', translate('settingsPaletteWidth'), PALETTE_WIDTH_CHOICES, (width) => translate('settingsPaletteWidthName', { width })),
    choice('paletteDensity', 'palette-density', translate('settingsPaletteDensity'), PALETTE_DENSITY_CHOICES, (density) => translate('settingsPaletteDensityName', { density })),
    check('paletteIcons', translate('settingsPaletteIcons'), 'palette-icons'),
    check('paletteSubtitles', translate('settingsPaletteSubtitles'), 'palette-subtitles'),
    check('paletteFooter', translate('settingsPaletteFooter'), 'palette-footer'));
  const results = section('settings-palette-results', translate('settingsPaletteResults'),
    choice('paletteScope', 'palette-scope', translate('settingsPaletteScope'), PALETTE_SCOPE_CHOICES, (scope) => translate('paletteScopeName', { scope })),
    fine(translate('settingsPaletteScopeNote'), 'settings-palette-scope-note'),
    check('paletteGrouping', translate('settingsPaletteGrouping'), 'palette-grouping'),
    check('paletteShowRecent', translate('settingsPaletteShowRecent'), 'palette-show-recent'),
    check('paletteNumbers', translate('settingsPaletteNumbers', { alt: IS_MAC ? '⌥' : 'Alt' }), 'palette-numbers'),
    check('paletteHints', translate('settingsPaletteHints'), 'palette-hints'),
    check('paletteRemember', translate('settingsPaletteRemember'), 'palette-remember'),
    check('paletteWebKeywords', translate('settingsPaletteWebKeywords'), 'palette-web-keywords'),
    fine(translate('settingsPaletteWebKeywordsNote', { list: WEB_KEYWORDS.map((site) => site.keyword + ' ' + site.engine).join(' · ') }), 'settings-palette-web-keywords-note'));
  // Your shortcuts, each with × to take it away, and how many actions are pinned; drawn again as they change.
  const mine = makeElement('div', 'palette-mine', null, 'settings-palette-mine-body');
  const drawMine = () => {
    const actions = paletteAllActions();
    const entries = Object.entries(preference('paletteKeys'));
    const list = makeElement('ul', 'palette-key-list', null, 'settings-palette-keys');
    list.setAttribute('aria-labelledby', 'settings-palette-mine');
    for (const [id, combo] of entries) {
      const action = actions.find((x) => x.id === id);
      const name = action ? paletteActionName(action) : id;
      const item = makeElement('li', 'palette-key-item', null, 'settings-palette-key');
      const remove = makeElement('button', 'palette-key-remove', null, 'settings-palette-key-remove');
      remove.type = 'button';
      remove.title = translate('settingsPaletteRemoveKey', { name });
      remove.setAttribute('aria-label', remove.title);
      remove.append(svgOf(ICON.close));
      remove.addEventListener('click', async (event) => {
        event.stopPropagation();
        if (!pointerAllowed() && event.detail !== 0) return;
        const keys = { ...preference('paletteKeys') };
        delete keys[id];
        await setPalettePreferences({ paletteKeys: keys });
        drawMine();
        (mine.querySelector('.palette-key-remove') || clearKeys).focus({ preventScroll: true }); // (its button is gone)
        toast(translate('paletteKeyRemoved', { name }));
      });
      item.append(makeElement('kbd', 'palette-key-combo', keyHint(combo).text, 'settings-palette-key-combo'), makeElement('span', 'palette-key-name', name, 'settings-palette-key-name'), remove);
      list.append(item);
    }
    mine.replaceChildren(entries.length ? list : fine(translate('settingsPaletteNoKeys'), 'settings-palette-no-keys'),
      fine(translate('settingsPalettePinnedCount', { count: preference('palettePinned').length }), 'settings-palette-pinned-count'));
  };
  const clearPins = button('settings-palette-clear-pins', translate('settingsPaletteClearPins'), 'settings-button', async () => { await setPalettePreferences({ palettePinned: [] }); drawMine(); toast(translate('settingsPalettePinsCleared')); });
  const clearKeys = button('settings-palette-clear-keys', translate('settingsPaletteClearKeys'), 'settings-button', async () => { await setPalettePreferences({ paletteKeys: {} }); drawMine(); toast(translate('settingsPaletteKeysCleared')); });
  const forget = button('settings-palette-forget', translate('settingsPaletteForget'), 'settings-button', async () => {
    await forgetPaletteHistory().catch(() => {});
    state.paletteRecent = [];
    state.paletteQueries = [];
    toast(translate('settingsPaletteForgot'));
  });
  const open = button('settings-palette-open', translate('settingsPaletteOpen'), 'settings-button', () => openPalette());
  const buttons = makeElement('div', 'palette-mine-buttons', null, 'settings-palette-buttons');
  buttons.append(clearPins, clearKeys, forget, open);
  drawMine();
  return [look, results, section('settings-palette-mine', translate('settingsPaletteMine'), fine(translate('settingsPaletteMineNote'), 'settings-palette-mine-note'), mine, buttons)];
}

// Settings -> Workspaces: how they behave (the settings), then each one as a card that opens to change it (its name, icon,
// colour and shortcut, its tabs, what it takes in by itself, what can be done with it), then a new one. What is typed saves
// itself a moment after typing stops; the rest at once.
const openEditors = new Map(); // workspace id -> whether its card is open in Settings (as opened or closed by hand; else: open when it is the only one)
const openRules = new Set(); // ...and whose "Also include automatically" is open
const editorSaves = new Set(); // ...and what its fields have yet to save (typed a moment ago): each saves it at once
// Saved at once, what was typed in them a moment ago (Settings closing, Windowful tabs closing: the page may be gone before
// it would have been). Resolves once it is, or after `most` milliseconds at most.
function saveEditorsNow(most = 300) {
  const saving = Promise.all([...editorSaves].map((saveNow) => saveNow()));
  return Promise.race([saving, new Promise((resolve) => setTimeout(resolve, most))]);
}
function workspaceSettings(preferences, { select, field, check, fine, section }) {
  const choice = (key, testid, label, choices, text) => {
    const control = select(testid, label, choices.map((value) => [value, text(value)]), preferences[key]);
    control.addEventListener('change', async () => {
      state.preferences = { ...(state.preferences || PREFERENCES_FALLBACK), [key]: control.value };
      await updatePreferences({ [key]: control.value }).catch(() => {});
    });
    return field(label, 'settings-' + testid + '-label', control);
  };
  const how = section('settings-workspaces-how', translate('settingsWorkspacesHow'),
    choice('workspaceWindow', 'workspace-window', translate('settingsWorkspaceWindow'), WORKSPACE_WINDOW_CHOICES, (value) => translate('settingsWorkspaceWindowChoice', { choice: value })),
    choice('workspaceJoin', 'workspace-join', translate('settingsWorkspaceJoin'), WORKSPACE_JOIN_CHOICES, (value) => translate('settingsWorkspaceJoinChoice', { choice: value })),
    fine(translate('settingsWorkspaceJoinNote'), 'settings-workspace-join-note'),
    choice('workspaceLeave', 'workspace-leave', translate('settingsWorkspaceLeave'), WORKSPACE_LEAVE_CHOICES, (value) => translate('settingsWorkspaceLeaveChoice', { choice: value })),
    check('workspaceLazy', translate('settingsWorkspaceLazy'), 'workspace-lazy'),
    check('workspaceFollow', translate('settingsWorkspaceFollow'), 'workspace-follow'),
    check('showWorkspaceTags', translate('settingsShowWorkspaceTags'), 'show-workspace-tags', () => refresh()));
  const add = button('settings-workspace-new', translate('workspaceNew'), 'settings-button', () => newWorkspaceMenu(add, { direct: true }));
  add.setAttribute('aria-haspopup', 'menu');
  const list = section('settings-workspaces-list', translate('settingsWorkspacesList'), fine(translate('settingsWorkspacesNote'), 'settings-workspaces-note'), ...state.workspaces.map(workspaceEditor), add);
  return [how, list];
}
// One workspace's card: a row that opens it (its colour, icon, name, how many of its tabs are open, its shortcut), and, open,
// what can be changed.
function workspaceEditor(workspace) {
  const id = workspace.id, open = openEditors.has(id) ? openEditors.get(id) : state.workspaces.length === 1;
  const membership = workspaceMembership();
  const box = makeElement('section', 'settings-section workspace-editor' + (open ? ' open' : ''), null, 'settings-workspace');
  box.dataset.workspace = id;
  box._signature = editorSignature(workspace, membership);
  box.setAttribute('aria-labelledby', 'workspace-title-' + id);
  // (a change that waited while a field of it had the focus: shown once the focus leaves its fields)
  box.addEventListener('focusout', (event) => {
    const next = event.relatedTarget instanceof Element && box.contains(event.relatedTarget) ? event.relatedTarget : null;
    if (box._stale && !(next && next.matches('input, textarea'))) setTimeout(() => { if (box.isConnected && !state.done) refreshWorkspaceEditors(); }, 0);
  });
  const heading = makeElement('h3', 'workspace-heading', null, 'workspace-title');
  const summary = makeElement('button', 'workspace-summary', null, 'workspace-summary');
  summary.type = 'button';
  summary.setAttribute('aria-expanded', String(open));
  if (open) summary.setAttribute('aria-controls', 'workspace-body-' + id);
  const chevron = makeElement('span', 'chevron', null, 'workspace-summary-chevron');
  chevron.append(svgOf(ICON.chevron));
  const dot = makeElement('span', 'group-dot', null, 'workspace-dot');
  dot.dataset.groupColor = workspace.color;
  const name = makeElement('span', 'workspace-summary-name', workspaceLabel(workspace), 'workspace-summary-name');
  name.id = 'workspace-title-' + id;
  summary.append(chevron, dot, name, makeElement('span', 'workspace-summary-state', workspaceSummary(membership, id), 'workspace-tab-count'));
  if (workspace.key) summary.append(makeElement('kbd', '', shiftAltKey(workspace.key), 'workspace-summary-key'));
  summary.addEventListener('click', (event) => {
    event.stopPropagation();
    if (!pointerAllowed()) return;
    openEditors.set(id, !open);
    redrawWorkspaceEditor(id, '[data-testid="workspace-summary"]');
  });
  heading.append(summary);
  box.append(heading);
  if (open) box.append(workspaceEditorBody(workspace, membership));
  return box;
}
// What a card shows: it is drawn again (refreshWorkspaceEditors) only when that changed.
const editorSignature = (workspace, membership) => JSON.stringify([workspace, workspaceSummary(membership, workspace.id), workspace.tabs.map((member) => !!membership.memberTab(workspace.id, member.id)),
  state.workspace === workspace.id, state.workspaces.map((x) => x.key + x.name)]);
function workspaceEditorBody(workspace, membership) {
  const id = workspace.id;
  const body = makeElement('div', 'workspace-body', null, 'workspace-body');
  body.id = 'workspace-body-' + id;
  const save = (patch) => changeWorkspaces(({ list, current }) => ({ list: list.map((x) => (x.id === id ? { ...x, ...patch } : x)), current })).catch(() => {});
  // What is typed saves a moment after the last key, or at once on Enter, on leaving the field, as Settings or Windowful
  // tabs close (saveEditorsNow).
  let timer = 0, pending = {};
  const saveNow = () => {
    clearTimeout(timer);
    editorSaves.delete(saveNow);
    if (!Object.keys(pending).length) return null;
    const next = pending;
    pending = {};
    return save(next);
  };
  const later = (patch) => { pending = { ...pending, ...patch() }; clearTimeout(timer); timer = setTimeout(saveNow, 400); editorSaves.add(saveNow); };
  const typed = (control) => {
    control.addEventListener('change', saveNow);
    control.addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.isComposing && control.tagName === 'INPUT') saveNow(); });
  };
  const labelled = (text, control, testid, tag = 'label') => { const label = makeElement(tag, 'workspace-field', null, testid); label.append(makeElement('span', 'workspace-label', text, testid + '-text'), control); return label; };
  const name = makeElement('input', 'workspace-input', null, 'workspace-name-input');
  name.type = 'text';
  name.value = workspace.name;
  name.maxLength = WORKSPACE_LIMITS.NAME;
  name.addEventListener('input', () => { if (name.value.trim()) later(() => ({ name: name.value })); });
  typed(name);
  const icon = makeElement('input', 'workspace-input workspace-icon-input', null, 'workspace-icon-input');
  icon.type = 'text';
  icon.value = workspace.icon;
  icon.maxLength = WORKSPACE_LIMITS.ICON;
  icon.spellcheck = false;
  icon.addEventListener('input', () => later(() => ({ icon: icon.value })));
  typed(icon);
  const color = makeElement('select', '', null, 'workspace-color');
  for (const value of GROUP_COLORS) { const option = makeElement('option', '', translate('groupColorName', { color: value }), 'workspace-color-option'); option.value = value; option.selected = value === workspace.color; color.append(option); }
  color.setAttribute('aria-label', translate('groupColorLabel'));
  color.addEventListener('change', () => save({ color: color.value }));
  const keyChoice = makeElement('select', '', null, 'workspace-key');
  for (const value of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]) {
    const owner = value && state.workspaces.find((x) => x.key === value && x.id !== id);
    const option = makeElement('option', '', value ? shiftAltKey(value) + (owner ? ' · ' + owner.name : '') : translate('workspaceKeyNone'), 'workspace-key-option');
    option.value = String(value);
    option.disabled = !!owner;
    option.selected = value === workspace.key;
    keyChoice.append(option);
  }
  keyChoice.setAttribute('aria-label', translate('workspaceKey'));
  keyChoice.addEventListener('change', () => save({ key: Number(keyChoice.value) }));
  const fields = makeElement('div', 'workspace-fields', null, 'workspace-fields');
  fields.append(labelled(translate('workspaceName'), name, 'workspace-name'), labelled(translate('workspaceIcon'), icon, 'workspace-icon'),
    labelled(translate('groupColorLabel'), color, 'workspace-color-field', 'div'), labelled(translate('workspaceKey'), keyChoice, 'workspace-key-field', 'div'));
  // Its tabs, in their order (the order they open in): each one's page, whether it is open; up, down, out.
  const membersTitle = makeElement('h4', 'workspace-members-title', translate('workspaceMembers', { count: workspace.tabs.length }), 'workspace-members-title');
  membersTitle.id = 'workspace-members-' + id;
  const members = makeElement('ol', 'workspace-members', null, 'workspace-members');
  members.setAttribute('aria-labelledby', membersTitle.id);
  workspace.tabs.forEach((member, i) => members.append(memberRow(workspace, member, i, membership)));
  const windowTabs = memberTabsOf(CONTEXT.sourceWindow);
  const addWindow = windowTabs.length ? button('workspace-add-window', translate('workspaceAddWindowTabs', { count: windowTabs.length }), 'small', () => addToWorkspace(id, adding(windowTabs))) : null;
  // What it takes in by itself while open (its rules): closed at first, unless it has some.
  const lines = (text) => text.split('\n').map((line) => line.trim()).filter(Boolean);
  const area = (field, testid, placeholder) => {
    const control = makeElement('textarea', 'workspace-area', null, testid);
    control.rows = 3;
    control.value = workspace[field].join('\n');
    control.placeholder = placeholder;
    control.spellcheck = false;
    control.addEventListener('input', () => later(() => ({ [field]: lines(control.value) })));
    typed(control);
    return control;
  };
  const pinned = makeElement('input', '', null, 'workspace-pinned');
  pinned.type = 'checkbox';
  pinned.checked = workspace.pinned;
  pinned.addEventListener('change', () => save({ pinned: pinned.checked }));
  const pinnedLabel = makeElement('label', 'check', translate('workspacePinned'), 'workspace-pinned-label');
  pinnedLabel.prepend(pinned);
  const rulesShown = openRules.has(id) || workspace.sites.length > 0 || workspace.groups.length > 0 || workspace.pinned;
  const rules = makeElement('div', 'workspace-rules', null, 'workspace-rules');
  rules.id = 'workspace-rules-' + id;
  rules.hidden = !rulesShown;
  rules.append(makeElement('p', 'popover-fine-print', translate('workspaceRulesNote'), 'workspace-rules-note'),
    labelled(translate('workspaceSites'), area('sites', 'workspace-sites', 'dev.azure.com/contoso/shop\n*wrike.com'), 'workspace-sites-field'), makeElement('p', 'popover-fine-print', translate('workspaceSitesNote'), 'workspace-sites-note'),
    labelled(translate('workspaceGroups'), area('groups', 'workspace-groups', ''), 'workspace-groups-field'), pinnedLabel);
  const rulesToggle = makeElement('button', 'workspace-rules-toggle', null, 'workspace-rules-toggle');
  rulesToggle.type = 'button';
  rulesToggle.setAttribute('aria-expanded', String(rulesShown));
  rulesToggle.setAttribute('aria-controls', rules.id);
  const rulesChevron = makeElement('span', 'chevron', null, 'workspace-rules-chevron');
  rulesChevron.append(svgOf(ICON.chevron));
  rulesToggle.append(rulesChevron, makeElement('span', '', translate('workspaceRules'), 'workspace-rules-label'));
  rulesToggle.addEventListener('click', (event) => {
    event.stopPropagation();
    if (!pointerAllowed()) return;
    rules.hidden = !rules.hidden;
    if (rules.hidden) openRules.delete(id); else openRules.add(id);
    rulesToggle.setAttribute('aria-expanded', String(!rules.hidden));
  });
  // What can be done with it.
  const open = openCount(membership, id) > 0, closed = membership.closedMembers(id).length, at = state.workspaces.findIndex((x) => x.id === id);
  const moved = (step, testid) => async () => {
    await moveWorkspace(id, step);
    await openSettings(settingsAnchor || elements.menuButton, true);
    const again = document.querySelector('.settings-back [data-workspace="' + id + '"] [data-testid="' + testid + '"]') || document.querySelector('.settings-back [data-workspace="' + id + '"] [data-testid="workspace-summary"]');
    if (again) again.focus({ preventScroll: true });
  };
  const actions = makeElement('div', 'workspace-actions', null, 'workspace-actions');
  const remove = button('workspace-delete', translate('workspaceDelete'), 'small danger', () => askDeleteWorkspace(id, remove));
  if (workspace.tabs.length) remove.setAttribute('aria-haspopup', 'menu'); // (it asks first)
  actions.append(...[
    button('workspace-use', translate(state.workspace === id ? 'workspaceAll' : 'workspaceUse'), 'small', () => { closeSettings(); switchWorkspace(state.workspace === id ? null : id); }),
    !open && closed && button('workspace-open-window', translate('workspaceOpenWindow'), 'small', () => { closeSettings(); openWorkspaceWindow(id); }),
    open && button('workspace-close', translate('workspaceClose'), 'small', () => closeWorkspace(id)),
    button('workspace-duplicate', translate('workspaceDuplicate'), 'small', () => duplicateWorkspace(id)),
    at > 0 && button('workspace-move-up', translate('workspaceMove', { way: 'up' }), 'small', moved(-1, 'workspace-move-up')),
    at < state.workspaces.length - 1 && button('workspace-move-down', translate('workspaceMove', { way: 'down' }), 'small', moved(1, 'workspace-move-down')),
    remove,
  ].filter(Boolean));
  body.append(fields, membersTitle, workspace.tabs.length ? members : makeElement('p', 'popover-fine-print', translate('workspaceMembersEmpty'), 'workspace-members-empty'),
    ...(addWindow ? [addWindow] : []), rulesToggle, rules, actions);
  for (const control of [color, keyChoice]) fancySelect(control, { inPop: true });
  return body;
}
// One of its tabs in its card: its icon, title (the name given to it, else its page's) and site, "open" while it is; ↑ ↓ ×.
function memberRow(workspace, member, index, membership) {
  const row = makeElement('li', 'workspace-member', null, 'workspace-member');
  row.dataset.member = member.id;
  row.title = member.url;
  const icon = makeElement('img', 'favicon', null, 'workspace-member-favicon');
  icon.src = favicon(member.url);
  icon.alt = '';
  const title = makeElement('span', 'workspace-member-title', customTitle(member.url) || member.title || siteOf(member.url), 'workspace-member-title');
  title.id = 'workspace-member-' + workspace.id + '-' + member.id; // (what its buttons act on, for screen readers)
  row.append(icon, title, makeElement('span', 'workspace-member-host', siteOf(member.url), 'workspace-member-host'));
  if (membership.memberTab(workspace.id, member.id)) row.append(makeElement('span', 'tag workspace-member-open', translate('workspaceMemberOpen'), 'workspace-member-open'));
  const last = workspace.tabs.length - 1;
  const step = (testid, iconName, label, to, disabled) => {
    const control = makeElement('button', 'workspace-member-button', null, testid);
    control.type = 'button';
    control.disabled = disabled;
    control.title = label;
    control.setAttribute('aria-label', label);
    control.setAttribute('aria-describedby', title.id);
    control.append(svgOf(ICON[iconName]));
    control.addEventListener('click', async (event) => {
      event.stopPropagation();
      if (!pointerAllowed()) return;
      if (testid === 'workspace-member-remove') return removeFromWorkspace(workspace.id, [member.id]);
      await moveMembers(workspace.id, [member.id], to);
      await readWorkspaces();
      if (state.done) return;
      refresh();
      // (the focus stays with the tab it moved: on the same button, or, at an end now, on the other one)
      const other = testid === 'workspace-member-up' ? 'workspace-member-down' : 'workspace-member-up';
      redrawWorkspaceEditor(workspace.id, `[data-member="${member.id}"] [data-testid="${testid}"]:not(:disabled), [data-member="${member.id}"] [data-testid="${other}"]`);
    });
    return control;
  };
  row.append(step('workspace-member-up', 'arrowUp', translate('workspaceMove', { way: 'up' }), index - 1, index === 0),
    step('workspace-member-down', 'arrowDown', translate('workspaceMove', { way: 'down' }), index + 1, index === last),
    step('workspace-member-remove', 'close', translate('memberRemove', { name: workspaceLabel(workspace) }), 0, false));
  return row;
}
// Draw one card again (after a change to it), the focus where it was in it (by its test id), or on `focus` (a selector in
// it); when that control is gone (Close, once its tabs closed), on the card's heading: never behind Settings.
function redrawWorkspaceEditor(id, focus = null) {
  const box = document.querySelector('.settings-back [data-workspace="' + id + '"]');
  const workspace = workspaceById(id);
  if (!box || !workspace) return;
  const mark = settingsFocusMark(box);
  const fresh = workspaceEditor(workspace);
  box.replaceWith(fresh);
  const target = (focus && fresh.querySelector(focus)) || (mark && (settingsFocusFind(fresh, mark) || fresh.querySelector('[data-testid="workspace-summary"]')));
  if (target) target.focus({ preventScroll: true });
}
// The workspaces changed while Settings is open (the background, a press elsewhere): each card that shows something else now
// is drawn again; one added or deleted, all of Settings. Not while one of its text fields has the focus (typing in it would
// lose its place): that waits until the focus leaves the card.
function refreshWorkspaceEditors() {
  const boxes = [...document.querySelectorAll('.settings-back .workspace-editor')];
  const typing = (box) => box.contains(document.activeElement) && document.activeElement.matches('input, textarea');
  const busy = boxes.find(typing);
  if (boxes.length !== state.workspaces.length || boxes.some((box, i) => box.dataset.workspace !== state.workspaces[i].id)) {
    if (busy) busy._stale = true; else openSettings(settingsAnchor || elements.menuButton, true);
    return;
  }
  const membership = workspaceMembership();
  for (const box of boxes) {
    const workspace = workspaceById(box.dataset.workspace);
    if (!workspace || box._signature === editorSignature(workspace, membership)) continue;
    if (box === busy) box._stale = true; else redrawWorkspaceEditor(workspace.id);
  }
}

// Settings -> Shortcuts: each command with the key Chrome has for it now, or "Not set" (then only the in-page
// fallback answers, on web pages). Read anew each time, as the keys change on Chrome's page, not here.
async function settingsCommands() {
  const list = document.querySelector('.settings-back .command-list');
  if (!list) return;
  let commands = [];
  try { commands = await chrome.commands.getAll(); } catch {}
  if (!list.isConnected) return;
  list.replaceChildren(...COMMANDS.map((command) => commandRow(command, (commands.find((x) => x.name === command.name) || {}).shortcut || '')));
}
// "Alt+Q" (Windows, Linux) or "⌥Q" (Chrome's Mac form): one keycap per key.
const keyCaps = (shortcut) => (shortcut.includes('+') ? shortcut.split('+') : [...shortcut]).filter(Boolean);
function commandRow(command, shortcut) {
  const name = translate(command.label);
  const row = makeElement('li', 'command-row' + (shortcut ? '' : ' unset'), null, 'settings-command');
  const text = makeElement('div', 'command-text', null, 'settings-command-text');
  text.append(makeElement('span', 'command-name', name, 'settings-command-name'), makeElement('span', 'command-description', translate(command.description), 'settings-command-description'));
  if (!shortcut) text.append(makeElement('span', 'command-note', translate('settingsKeysUnsetNote', { key: ALT + command.key }), 'settings-command-unset-note'));
  const keys = makeElement('span', 'command-keys', null, 'settings-command-keys');
  if (shortcut) keys.append(...keyCaps(shortcut).map((key) => makeElement('kbd', '', key, 'settings-command-key')));
  else keys.append(makeElement('span', 'command-unset', translate('settingsKeysUnset'), 'settings-command-unset'));
  const change = button('settings-command-change', translate('settingsKeysChange'), 'small', openShortcutSettings);
  change.setAttribute('aria-label', translate('settingsKeysChangeAria', { name }));
  row.append(text, keys, change);
  return row;
}

// ---- the shortcuts card (ⓘ in the header): every key and mouse action, in groups (Settings -> Shortcuts lists
// them too). It takes the focus, keeps Tab inside, and closes with Esc, a press outside, its × or ⓘ again; the
// focus goes back to ⓘ.
// The palette's keys, for the keyboard shortcuts' list and the palette's own "?".
function paletteShortcutRows() {
  const altPrefix = IS_MAC ? '⌥' : 'Alt+', ctrlPrefix = IS_MAC ? '⌘' : 'Ctrl+';
  return [
    [[PALETTE_KEY], translate('keyPalette')], [['>', ctrlPrefix + 'K'], translate('keyPaletteIn')], [['Shift+Enter'], translate('keyPaletteStay')],
    [Object.keys(PALETTE_PREFIXES), translate('keyPalettePrefixes')], [['Tab', '←', '→'], translate('keyPaletteScopes')],
    [[altPrefix + '1', '…', altPrefix + '9'], translate('keyPaletteNumbers')], [[altPrefix + '↑', altPrefix + '↓'], translate('keyPaletteHistory')],
    [['PgUp', 'PgDn', ctrlPrefix + 'Home', ctrlPrefix + 'End'], translate('keyPaletteJump')], [['Shift+F10', translate('keyboardMenuKey')], translate('keyPaletteMenu')],
    [[ctrlPrefix + 'C'], translate('keyPaletteCopy')],
  ];
}
function shortcutGroups() {
  const altPrefix = IS_MAC ? '⌥' : 'Alt+', ctrlPrefix = IS_MAC ? '⌘' : 'Ctrl+', ALT_KEY = IS_MAC ? '⌥' : 'Alt', CTRL_KEY = IS_MAC ? '⌘' : 'Ctrl';
  return [
    ['open', translate('keysGroupOpen'), [
      [[altPrefix + 'Q'], translate('keyPreviousTab')], [[altPrefix + 'W'], translate('keyNextTab')], [['Shift+' + altPrefix + 'Q', 'Shift+' + altPrefix + 'W'], translate('keyReverse')],
      [[altPrefix + 'E'], translate('keyStay')], [[translate('keyboardLetGo', { key: ALT_KEY })], translate('keyRelease')],
      [[translate('keyboardWheel', { key: ALT_KEY })], translate('keyWheel')], [[altPrefix + 'Tab', 'Shift+' + altPrefix + 'Tab'], translate('keyTabHeld')],
    ]],
    ['move', translate('keysGroupMove'), [
      [['←', '→', '↑', '↓'], translate('keyPick')], [['Home', 'End', 'PgUp', 'PgDn'], translate('keyJump')], [[altPrefix + '1', '…', altPrefix + '9'], translate('keyNumber')], [['1', '…', '9'], translate('keyNumberPlain')],
      [[IS_MAC ? '⌃←' : 'Ctrl+←', IS_MAC ? '⌃→' : 'Ctrl+→'], translate('keyWindow')], [[IS_MAC ? '⌫' : 'Backspace'], translate('keyLeaveGroup')],
      [[shiftAltKey('←'), shiftAltKey('→')], translate('keyMoveTab')], [[shiftAltKey('Home'), shiftAltKey('End')], translate('keyMoveTabEnds')],
    ]],
    ['action', translate('keysGroupAction'), [
      [['Enter'], translate('keyOpen')], [['Shift+Enter'], translate('keyOpenTyped')], [['Space'], translate('keyPreview')], [[translate('keyboardClick', { key: 'Shift' })], translate('keyBigClick')],
      [[IS_MAC ? '⌘⌫' : 'Del', translate('keyboardMiddle')], translate('keyClose')], [[ctrlPrefix + 'Z'], translate('keyUndo')], [[altPrefix + 'S'], translate('keyStar')], [[altPrefix + 'P'], translate('keyCapture')], [[altPrefix + 'L'], translate('keyRelated')], [[altPrefix + 'B'], translate('keyOpener')],
      [[altPrefix + 'J'], translate('keyJumpLetters')], [['F2'], translate('keyRename')],
      [['Shift+F10', translate('keyboardMenuKey'), translate('keyboardRight')], translate('keyActions')],
      [[translate('keyboardClick', { key: CTRL_KEY }), ctrlPrefix + 'Space'], translate('keyTick')], [[translate('keyboardClickBox', { key: 'Shift' })], translate('keyRange')], [['Shift+←→↑↓'], translate('keyExtend')],
      [[translate('keyboardDrag')], translate('keyDrag')],
    ]],
    ['search', translate('keysGroupSearch'), [[[ctrlPrefix + 'F'], translate('keySearch')], [[translate('keyboardType')], translate('keyType')], [['↑', '↓'], translate('keyResults')],
      [[altPrefix + '↓', altPrefix + '↑'], translate('keySearchSource')], [['in:', 'site:'], translate('keySearchOperators')]]],
    ['palette', translate('keysGroupPalette'), paletteShortcutRows()],
    ['views', translate('keysGroupViews'), [
      [[IS_MAC ? '⌘Y' : 'Ctrl+H'], translate('keyHistory')], [[IS_MAC ? '⌘⌥B' : 'Ctrl+Shift+O'], translate('keyBookmarks')],
      [['Enter'], translate('keyViewOpen')], [[ctrlPrefix + 'Enter', translate('keyboardMiddle')], translate('keyViewBehind')], [['Space', translate('keyboardClick', { key: 'Shift' })], translate('keyPreview')],
      [[ctrlPrefix + 'Space', translate('keyboardClick', { key: CTRL_KEY })], translate('keyTick')], [[translate('keyboardClickBox', { key: 'Shift' })], translate('keyRange')], [[ctrlPrefix + 'A'], translate('keyViewAll')],
      [[IS_MAC ? '⌘⌫' : 'Del'], translate('keyViewDelete')], [['F2'], translate('keyViewEdit')], [['→', '←'], translate('keyViewFolder')], [['*'], translate('keyViewSiblings')],
      [[ctrlPrefix + '↑', ctrlPrefix + '↓'], translate('keyViewNudge')], [['Home', 'End', 'PgUp', 'PgDn'], translate('keyViewJump')], [[translate('keyboardDrag')], translate('keyViewDrag')],
      [['Esc'], translate('keyViewEscape')],
    ]],
    ['workspaces', translate('keysGroupWorkspaces'), [[[shiftAltKey(1), '…', shiftAltKey(9)], translate('keyWorkspace')], [[shiftAltKey(0)], translate('keyWorkspaceAll')],
      [[shiftAltKey('`')], translate('keyPagePreviousWorkspace')], [[shiftAltKey(']'), shiftAltKey('[')], translate('keyWorkspaceStep')],
      [[altPrefix + 'A'], translate('keyAddToWorkspace')], [[ctrlPrefix + 'Enter', translate('keyboardClick', { key: CTRL_KEY }), translate('keyboardMiddle')], translate('keyMemberBehind')]]],
    ['page', translate('keysGroupPage'), [
      [[shiftAltKey('C')], translate('keyPageCopy')], [[shiftAltKey('S')], translate('keyPageStar')], [[shiftAltKey('Z')], translate('keyPageLast')], [[shiftAltKey('F')], translate('keyPageSite')], [[shiftAltKey('J')], translate('keyPageJump')],
      [[shiftAltKey('P')], translate('keyPagePin')], [[shiftAltKey('M')], translate('keyPageMute')], [[shiftAltKey('D')], translate('keyPageDuplicate')], [[shiftAltKey(1), '…', shiftAltKey(0)], translate('keyPageWorkspace')],
      [[shiftAltKey('A')], translate('keyPageAddToWorkspace')], [[shiftAltKey('`')], translate('keyPagePreviousWorkspace')], [[shiftAltKey(']'), shiftAltKey('[')], translate('keyWorkspaceStep')],
    ]],
    ['esc', translate('keysGroupEscape'), [[['Esc'], translate('keyEscape')]]],
  ];
}
// shortcutGroups() as sections of keys and what they do: the ⓘ card's body, and Settings -> Shortcuts.
// `idPrefix` keeps the headings' ids apart.
function shortcutSections(idPrefix) {
  return shortcutGroups().map(([id, name, rows]) => {
    const groupSection = makeElement('section', 'keys-group', null, 'keys-group');
    const groupHeading = makeElement('h5', '', name, 'keys-group-title');
    groupHeading.id = idPrefix + id;
    groupSection.setAttribute('aria-labelledby', groupHeading.id);
    const descriptionList = makeElement('dl', '', null, 'keys-list');
    for (const [keys, what] of rows) {
      const comboElement = makeElement('dt', '', null, 'keys-combo');
      keys.forEach((key, i) => { if (i) comboElement.append(makeElement('span', 'key-or', ' / ', 'keys-or')); comboElement.append(makeElement('kbd', '', key, 'keys-key')); });
      descriptionList.append(comboElement, makeElement('dd', '', what, 'keys-action'));
    }
    groupSection.append(groupHeading, descriptionList);
    return groupSection;
  });
}
function openShortcuts(anchor = elements.keysButton) {
  const open = document.querySelector('.popover.keys-popover');
  closePops();
  if (open) return;
  const popover = makeElement('div', 'popover keys-popover', null, 'keys-popover');
  popover.id = 'keys-popover';
  popover.setAttribute('role', 'dialog');
  popover.setAttribute('aria-modal', 'true'); // Tab stays in it (keepFocusIn) until it closes
  popover.setAttribute('aria-labelledby', 'keys-heading');
  const title = makeElement('h4', '', translate('keysTitle'), 'keys-title');
  title.id = 'keys-heading';
  const x = makeElement('button', 'note-close', null, 'keys-close');
  x.type = 'button';
  x.title = translate('keysClose');
  x.setAttribute('aria-label', translate('keysClose'));
  x.append(svgOf(ICON.close));
  x.addEventListener('click', (event) => { event.stopPropagation(); popover.close(); });
  const body = makeElement('div', 'keys-body', null, 'keys-body');
  // It can take the focus, so the keyboard scrolls it (the arrows, PgUp / PgDn, Home / End): the list is longer than the card.
  body.tabIndex = 0;
  body.setAttribute('role', 'region');
  body.setAttribute('aria-labelledby', 'keys-heading');
  body.append(...shortcutSections('kg-'), makeElement('p', 'popover-fine-print', translate('keysInSettings'), 'keys-settings-note'));
  const head = makeElement('div', 'keys-head', null, 'keys-header');
  head.append(title, x);
  popover.append(head, body);
  popover.addEventListener('click', (event) => event.stopPropagation());
  popover.addEventListener('keydown', (event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); popover.close(); } });
  const outside = (event) => { if (!popover.contains(event.target) && !anchor.contains(event.target)) popover.close(); };
  popover.close = () => {
    if (!popover.isConnected) return;
    popover.remove();
    document.removeEventListener('mousedown', outside, true);
    anchor.setAttribute('aria-expanded', 'false');
    anchor.focus({ preventScroll: true });
  };
  elements.app.append(popover);
  anchor.setAttribute('aria-expanded', 'true');
  dropFrom(popover, anchor.getBoundingClientRect(), { fit: true });
  setTimeout(() => { if (popover.isConnected) document.addEventListener('mousedown', outside, true); }, 0);
  x.focus({ preventScroll: true });
}

// Runs once per open, after the first render.
// Tabs the automatic tidying archived since the switcher last opened (Settings -> Archive tabs not used for): said once.
async function announceTidied() {
  const tidied = (await chrome.storage.session.get(KEY.TIDIED).catch(() => ({})))[KEY.TIDIED];
  if (!tidied || !(tidied.count > 0) || state.done) return;
  chrome.storage.session.remove(KEY.TIDIED).catch(() => {});
  toast(translate('tidiedArchived', { count: tidied.count }), null, { label: translate('tidiedShow'), run: () => openArchive().catch((error) => toast(translate('errorArchiveOpen'), error)) });
}
// Tabs closed along with the one Windowful tabs sat on (closeMany): it closed with them before it could offer Undo, so
// its next open does (the note, and Ctrl+Z), for a while after. Said once.
async function offerUndoLeft() {
  const left = (await chrome.storage.session.get(KEY.CLOSED_UNDO).catch(() => ({})))[KEY.CLOSED_UNDO];
  if (!left) return;
  chrome.storage.session.remove(KEY.CLOSED_UNDO).catch(() => {});
  const tabs = Array.isArray(left.tabs) ? left.tabs.filter((x) => x && typeof x.url === 'string' && Number.isInteger(x.windowId)) : [];
  if (!tabs.length || !(Date.now() - left.at < LIMITS.CLOSED_UNDO_MILLISECONDS) || state.done) return;
  state.undo.push({ kind: 'close', tabs, count: tabs.length, at: left.at, inGroup: null }); // (at: when they closed, so the browser's own copies come back, with their history)
  undoToast(translate('closedCount', { count: tabs.length }));
}
async function firstRun() {
  announceTidied().catch(() => {});
  offerUndoLeft().catch(() => {});
  let onboard = { tour: true }, review = null, firstToday = false;
  const today = dayOf();
  try {
    [onboard, review] = await Promise.all([getOnboard(), updateReview((currentReview) => { firstToday = currentReview.day !== today; return { ...currentReview, opens: currentReview.opens + 1, day: today }; })]);
    if (!onboard.flyout) updateOnboard({ flyout: true }).catch(() => {}); // opened once: the "press Alt+Q" flyout has done its job
  } catch { return; }
  const unread = !notesShown && !!onboard.seen && compareVersions(VERSION, onboard.seen) > 0; // updated since the notes last showed (not shown here meanwhile)
  paintWhatsNewDot(unread);
  if (CONTEXT.show) return; // opened to show something (the toolbar button's menu): nothing else comes over it
  if (!onboard.tour) return whenTapMode(() => tourStep(0));
  // Updated: the new versions' notes (read while Alt may still be held; the tour came first on a fresh install, where
  // nothing is new). Not shown (Alt let go first, something begun over it): the dot stays until they are read.
  if (unread) {
    loadReleases().catch(() => {});
    return whenTapMode(() => showWhatsNew({ since: onboard.seen }).catch(() => {}));
  }
  const plan = reviewPrompt(review, Date.now(), { firstToday });
  if (plan === 'ask') {
    updateReview((currentReview) => ({ ...currentReview, asks: currentReview.asks + 1, lastAsk: Date.now() })).catch(() => {});
    whenTapMode(askStep1);
  }
}

// While a dialog is open it takes the keyboard: Esc closes it, the tour has arrow keys, the arrows scroll "What’s new",
// everything else (Tab, Enter, typing in the feedback box) works on the dialog itself.
// Ctrl+H (⌘Y on a Mac, as Chrome there) the history, Ctrl+Shift+O (⌘⌥B) the bookmarks, from the switcher or from
// one view to the other. True when the key was one of them.
function viewKey(event) {
  if (event.altKey && !IS_MAC) return false;
  const ctrlOrMeta = IS_MAC ? event.metaKey : event.ctrlKey;
  if (!ctrlOrMeta) return false;
  const isHistoryKey = IS_MAC ? event.code === 'KeyY' && !event.shiftKey : event.code === 'KeyH' && !event.shiftKey;
  const marks = IS_MAC ? event.code === 'KeyB' && event.altKey : event.code === 'KeyO' && event.shiftKey;
  if (!isHistoryKey && !marks) return false;
  event.preventDefault();
  event.stopPropagation();
  if (event.repeat) return true;
  if (isHistoryKey) { if (historyOpen()) closeHistory(); else openHistory().catch((error) => toast(translate('actionFailed'), error)); }
  else if (bookmarksOpen()) closeBookmarks(); else openBookmarks().catch((error) => toast(translate('bookmarksViewError'), error));
  return true;
}
function dialogKey(event) {
  if (event.target instanceof Element && event.target.closest('.menu')) return; // a select's list over the dialog: its own keys
  if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); return state.modal === 'tour' ? endTour() : askLater(); }
  if (state.modal === 'whats-new') return scrollNotes(event);
  if (state.modal === 'tour' && !event.altKey && !event.ctrlKey && !event.metaKey) {
    const direction = event.key === 'ArrowRight' || event.key === 'ArrowLeft' ? ahead(event.key) : 0;
    if (direction > 0) { event.preventDefault(); tourAt < TOUR.length - 1 ? tourStep(tourAt + 1) : endTour(); }
    else if (direction < 0) { event.preventDefault(); tourStep(tourAt - 1); }
  }
}

// ------------------------------------------------------------------ input
const MODIFIERS = new Set(['Alt', 'Control', 'Meta']);
const MENU_KEYS = new Set(['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'Enter', ' ', 'Escape']); // (a menu's own, Alt held or not)

// Is Option/Alt down right now (without Ctrl, so AltGr typing still works)?
// On a Mac, Option+letter types a symbol (Option+W is "∑") through the
// system's text input, which can slip past a cancelled keydown and even
// start a composition. So the search box also refuses text while it's down.
let altDown = false;
function trackAlt(event) { altDown = event.altKey && !event.ctrlKey; }

function onKeyDown(event) {
  if (state.done) return;
  if (refreshing) { // (still opening, or a prepared frame just shown, reading the tabs again: acts once they are current)
    // A letter goes into the box as typed (Chrome types it there; played back later, it would only focus the box). Not
    // when it opens with the jump letters (Alt+Shift+J on a page): a letter is for them, which show once the cards are current.
    const letter = event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey;
    if (letter && CONTEXT.show !== 'jump') { const field = state.palette ? elements.paletteInput : elements.search; if (document.activeElement !== field) field.focus({ preventScroll: true }); return; }
    if (!MODIFIERS.has(event.key)) { event.preventDefault(); event.stopPropagation(); }
    return whenCurrent(() => onKeyDown(event));
  }
  if (!launched) { if (event.key === 'Alt' && !event.repeat && takeLaunch) releaseWaiting = false; return; } // (Alt pressed again: held, after all)
  trackAlt(event);
  // Tab moves the focus through the page's controls, within the top layer; only while Alt is still held
  // from Alt+Q / Alt+W does it step through the cards, like Alt+Tab (below).
  if (event.key === 'Tab' && !state.holding) return keepFocusIn(event);
  if (state.palette) return paletteKey(event); // the command palette has the keyboard
  if (!(event.shiftKey && !event.altKey && event.key.startsWith('Arrow')) && !MODIFIERS.has(event.key) && event.key !== 'Shift') state.shiftBase = null; // a run of Shift+arrows ends (Alt+Shift+arrows move a tab)
  if (event.key === 'Escape' && document.querySelector('.tip')) { event.preventDefault(); event.stopPropagation(); return hideTip(); } // the note tooltip first
  if (document.querySelector('.big-backdrop')) { // the big preview has the keyboard: Esc closes it, Enter opens that tab
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeBig(); }
    else if (event.key === 'Enter') {
      event.preventDefault();
      const entry = bigEntry, i = state.entries.indexOf(entry);
      closeBig();
      if (entry.kind === 'history' || entry.kind === 'bmk') { if (keysAllowed()) openPage(entry.url); else finish('cancel'); } else if (i >= 0) choose(i);
    }
    else if (event.key === ' ') { event.preventDefault(); closeBig(); } // Space again: close
    else if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') { // the next / previous card's preview
      event.preventDefault();
      const isHistory = bigEntry.kind === 'history' && state.historyView;
      const isBookmark = bigEntry.kind === 'bmk' && state.bookmarksView;
      const list = isHistory ? state.historyView.items : isBookmark ? state.bookmarksView.rows.filter((row) => row.n.url).map((row) => bookmarkEntry(row.n)) : state.entries;
      const count = list.length, i = list.indexOf(bigEntry);
      if (count && i >= 0) {
        const j = (((i + ahead(event.key)) % count) + count) % count;
        if (isHistory) historySelect(j); else if (isBookmark) bookmarksViewSelect(state.bookmarksView.rows.findIndex((row) => row.n === list[j].node)); else select(j);
        openBig(list[j]);
      }
    }
    else if (!MODIFIERS.has(event.key)) event.preventDefault();
    return;
  }
  if (state.modal) return dialogKey(event);
  if (viewKey(event)) return;
  if (drawerOpen()) return drawerKey(event);
  if (backupOpen()) return backupKey(event);
  if (highlightsOpen()) return highlightsKey(event);
  if (bookmarksOpen()) return bookmarksViewKey(event);
  if (historyOpen()) return historyKey(event);
  if (archiveOpen()) return archiveKey(event);
  if (settingsOpen()) return settingsKey(event);
  // Typing in any field other than the search box (a note, the Sort list), or pressing a button
  // in a card or a menu: the key belongs to that field or button, not to the switcher.
  const target = event.target instanceof Element ? event.target : null;
  const own = target && target.closest('.popover, .menu');
  if (target && target.closest('.downloads-popover')) return; // the media downloader has the keyboard (downloadsKey, downloadsListKey)
  if (target && target !== elements.search && target.matches('input, select, textarea')) {
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation();
      closePops();
      elements.search.focus({ preventScroll: true });
    }
    return;
  }
  // In a menu or a card (a note, the ⓘ card) every plain key stays there: Esc closes it, Enter/Space press, typing
  // doesn't jump to the search box behind it.
  // (In a menu, with Alt too: it may still be held from Alt+A. Its digits pick a workspace there, the arrows, Home, End,
  // Enter, Space and Esc are the menu's own, not the cards'. Not with Shift: Alt+Shift+digit switches workspaces.)
  const menuKey = !!own && own.classList.contains('menu') && !event.shiftKey && (/^Digit[1-9]$/.test(event.code) || MENU_KEYS.has(event.key));
  if (own && !event.ctrlKey && !event.metaKey && (!event.altKey || menuKey)) return;
  if (state.jump && jumpKey(event)) return; // the jump letters (Alt+J) take the letters
  // A button, link, checkbox... focused from the keyboard (Tab reaches them): Enter and Space press it, they
  // don't open the selected card; ↑/↓ on a select button open its list. (One that only has the focus because
  // it was clicked leaves Enter to the card, as before.)
  const control = target && target !== elements.search && target.closest('button, a[href], [role=button], [role=checkbox], [role=menuitem], [role=radio], [role=switch]');
  if (control && control.matches(':focus-visible') && (event.key === 'Enter' || event.key === ' ')) return;
  if (control && control.matches('.fancy-select') && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) return;
  const typing = document.activeElement === elements.search && elements.search.value !== '';
  const key = event.key;
  if (searchFrame && (key === 'Enter' || key === 'Tab' || key.startsWith('Arrow'))) flushSearch(); // act on what was just typed
  const altOnly = event.altKey && !event.ctrlKey && !event.metaKey;
  // Our Alt shortcuts must work even if the text system thinks it's composing.
  if (event.isComposing && !(altOnly && ['KeyQ', 'KeyW', 'KeyE', 'KeyS', 'KeyP', 'KeyR', 'KeyL', 'KeyB', 'KeyJ', 'KeyA'].includes(event.code))) return;
  // A fresh modifier press, or any key without a modifier, means the user
  // had already let go of the shortcut: from now on it's "tap" mode.
  if ((MODIFIERS.has(key) && !event.repeat) || (!event.altKey && !event.ctrlKey && !event.metaKey)) stopHolding();

  // Close the selected tab: Del, or Cmd+Backspace on a Mac (its "delete"
  // key is Backspace, which the search box needs).
  const closeKey = !typing && (key === 'Delete' || (IS_MAC && event.metaKey && key === 'Backspace'));

  // Hidden or covered by the page: don't act on keys the user can't see the
  // effect of - just get out of the way.
  const willAct = key === 'Enter' || closeKey || (altOnly && ['KeyQ', 'KeyW', 'KeyE', 'KeyS', 'KeyP', 'KeyR'].includes(event.code));
  if (willAct && !keysAllowed()) { event.preventDefault(); finish('cancel'); return; }

  // Holding the key sends repeats: close one tab per press, not one per repeat.
  if (closeKey) { event.preventDefault(); if (event.repeat) return; return closeTab(state.entries[state.selected]); }
  if (altOnly && event.code === 'KeyQ') { event.preventDefault(); return cyclePress(event.shiftKey ? 1 : -1); } // back a card
  if (altOnly && event.code === 'KeyW') { event.preventDefault(); return cyclePress(event.shiftKey ? -1 : 1); } // forward a card
  if (altOnly && event.code === 'KeyE') { event.preventDefault(); stopHolding(); return; } // stay open
  // Alt+R: the command palette (Chrome's shortcut opens it from pages; this is for when it is unassigned).
  if (altOnly && !event.shiftKey && event.code === 'KeyR') { event.preventDefault(); if (!event.repeat) openPalette({ from: 'switcher' }); return; }
  if (altOnly && event.code === 'KeyS') { event.preventDefault(); if (!event.repeat) star(state.entries[state.selected]); return; }
  if (altOnly && event.code === 'KeyP') { event.preventDefault(); if (!event.repeat) captureOne(state.entries[state.selected]); return; }
  if (altOnly && !event.shiftKey && event.code === 'KeyL' && !(IS_MAC && typing)) { event.preventDefault(); if (!event.repeat) showRelated(keyedEntry()); return; } // its related tabs
  if (altOnly && !event.shiftKey && event.code === 'KeyB' && !(IS_MAC && typing)) { event.preventDefault(); if (!event.repeat) selectOpener(keyedEntry()); return; } // the tab it was opened from
  // Alt+Shift+← / →: the selected tab (or group) one place along its window's tab strip, the way the arrow points;
  // Alt+Shift+Home / End: to the start / end of its window. (On a Mac, not while typing: Option+Shift+arrows select words.)
  if (altOnly && event.shiftKey && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key) && !(IS_MAC && typing)) {
    event.preventDefault();
    if (!keysAllowed()) return finish('cancel');
    return nudgeEntry(keyedEntry(), key === 'Home' ? 'start' : key === 'End' ? 'end' : ahead(key));
  }
  // Shift+F10 or the menu key on a window in the window list: its menu (rather than the selected card's).
  const windowRowFocused = target && elements.windows.contains(target) && target.closest('[data-window-id]');
  if (windowRowFocused && ((key === 'F10' && event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) || key === 'ContextMenu')) {
    event.preventDefault();
    menuKeyAt = performance.now();
    if (!event.repeat) windowMenu(Number(windowRowFocused.dataset.windowId));
    return;
  }
  // ...on a workspace's button: its menu.
  const workspaceChipFocused = target && elements.workspaces.contains(target) && target.closest('[data-workspace]');
  if (workspaceChipFocused && ((key === 'F10' && event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) || key === 'ContextMenu')) {
    event.preventDefault();
    menuKeyAt = performance.now();
    const workspace = workspaceById(workspaceChipFocused.dataset.workspace);
    if (!event.repeat && workspace) workspaceMenu(workspace, workspaceChipFocused);
    return;
  }
  if (altOnly && !event.shiftKey && event.code === 'KeyJ' && !(IS_MAC && typing)) { event.preventDefault(); if (!event.repeat) startJump(); return; } // the jump letters (Alt+J again: jumpKey ends them)
  if (key === 'F2' && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) { event.preventDefault(); if (!event.repeat) renameTab(keyedEntry()); return; } // name the selected tab
  if (event.ctrlKey && (key === 'ArrowLeft' || key === 'ArrowRight')) { event.preventDefault(); return cycleScope(ahead(key)); }
  // Alt+↓ / Alt+↑ with the search's results showing: its filter (all, tabs, in pages, closed...), the next or the one before.
  if (altOnly && !event.shiftKey && (key === 'ArrowDown' || key === 'ArrowUp') && dropdownShown()) { event.preventDefault(); if (!event.repeat) cycleSearchSource(key === 'ArrowDown' ? 1 : -1); return; }
  // Shift+F10 or the menu key: the selected card's menu (everything its buttons do, and ticking it).
  if ((key === 'F10' && event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) || key === 'ContextMenu') {
    event.preventDefault();
    menuKeyAt = performance.now(); // Chrome's own context menu follows the key: not this time
    if (!event.repeat) cardMenu();
    return;
  }
  if ((event.ctrlKey || event.metaKey) && event.code === 'KeyF') { event.preventDefault(); elements.search.focus(); elements.search.select(); return; }
  // Ctrl+K (⌘K): the command palette (Esc comes back here).
  if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.code === 'KeyK') { event.preventDefault(); if (!event.repeat) openPalette({ from: 'switcher' }); return; }
  // Ctrl+Z does what the shown note's Undo does (a snooze, an archive...); without one, it takes back the last close,
  // merge or move. In a search box with text and no note offering Undo, it stays the box's own undo.
  if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.code === 'KeyZ' && (!elements.search.value || (toastAction && !elements.toast.hidden))) { event.preventDefault(); if (!event.repeat && !toastUndo()) undoLast(); return; }
  // Ctrl+Space (⌘Space) ticks or unticks the selected card; Space alone is its big preview.
  if (key === ' ' && (event.ctrlKey || event.metaKey) && !event.altKey) {
    event.preventDefault();
    const currentEntry = state.entries[state.selected];
    if (!event.repeat && currentEntry && (currentEntry.kind === 'tab' || currentEntry.kind === 'group')) pick(currentEntry);
    return;
  }
  // Shift+arrows tick a range from the selected card (not while typing, where they select text, nor in the dropdown).
  if (event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey && key.startsWith('Arrow') && !typing && !((key === 'ArrowUp' || key === 'ArrowDown') && dropdownShown())) {
    event.preventDefault();
    return extendPick(key);
  }
  // Alt+Shift+1…9: that workspace; Alt+Shift+0: all tabs; Alt+Shift+`: the one in use before; Alt+Shift+] / [: the next one
  // along their buttons, the one before. Alt+A: the selected (or ticked) tabs into a workspace, from a menu (their digits
  // pick them there too).
  // (a menu open, Alt+A's: it closes, only the switch happens)
  if (altOnly && event.shiftKey && /^Digit[0-9]$/.test(event.code) && !(IS_MAC && elements.search.value)) { event.preventDefault(); if (!event.repeat) { closePopsFirst(); workspaceKey(Number(event.code.slice(5))); } return; }
  if (altOnly && event.shiftKey && event.code === 'Backquote' && !(IS_MAC && elements.search.value)) { event.preventDefault(); if (!event.repeat) { closePopsFirst(); previousWorkspace(); } return; }
  if (altOnly && event.shiftKey && (event.code === 'BracketRight' || event.code === 'BracketLeft') && !(IS_MAC && elements.search.value)) { event.preventDefault(); if (!event.repeat) { closePopsFirst(); stepWorkspace(event.code === 'BracketRight' ? 1 : -1); } return; } // the next / the one before
  if (altOnly && !event.shiftKey && event.code === 'KeyA' && !(IS_MAC && typing)) { event.preventDefault(); if (!event.repeat) addSelectedToWorkspace(); return; }
  // 1-9 switch straight to the card with that number: Alt+number always (Alt may still be held from
  // Alt+Q), a plain number only while the search box doesn't have the focus: there it is search text, so a
  // title that starts with a number can be found ("2024 report").
  const searchFocused = document.activeElement === elements.search;
  if (/^Digit[1-9]$/.test(event.code) && !event.ctrlKey && !event.metaKey && (altOnly || (!event.altKey && !event.shiftKey && !searchFocused && !elements.search.value))) {
    event.preventDefault();
    if (event.repeat) return;
    if (!keysAllowed()) return finish('cancel');
    const i = Number(event.code.slice(5)) - 1;
    if (i < state.openCount && state.entries[i].kind !== 'member') choose(i); // (the numbered cards: open tabs and groups)
    return;
  }

  // Backspace in the empty search box: out of the group view (like going up a folder).
  if (key === 'Backspace' && state.inGroup !== null && !elements.search.value && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
    event.preventDefault();
    if (!event.repeat) leaveGroup();
    return;
  }

  switch (key) {
    case 'Escape':
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return; // one layer per press: a held Esc doesn't go on to close Windowful tabs
      if (elements.search.value) { elements.search.value = ''; state.query = ''; state.searchSource = 'all'; refresh(); }
      else if (state.related) leaveRelated();
      else if (state.duplicatesView) duplicatesView(false);
      else if (state.picked.size) clearPicks();
      else if (state.inGroup !== null) leaveGroup(); // the group view, back to all the tabs (Esc again closes Windowful tabs)
      else finish('cancel');
      return;
    case 'Enter':
      event.preventDefault();
      // Shift+Enter: what was typed, as an address or a Google search. With the dropdown up: its row.
      if (state.query.trim() && event.shiftKey) return openFromBox(state.query.trim());
      // Ctrl+Enter on a workspace's closed tab (its card, or its result): open it behind, Windowful tabs stays.
      if (event.ctrlKey || event.metaKey) {
        const row = dropdownShown() ? state.dropdown.items[state.dropdown.highlighted] : null, entry = row ? null : state.entries[state.selected];
        if (row && row.kind === 'member') return openMembers(row.workspace.id, [row.member.id], { focus: false });
        if (entry && entry.kind === 'member') return openMembers(entry.workspaceId, [entry.member.id], { focus: false });
      }
      if (dropdownShown()) return dropdownActivate(state.dropdown.items[state.dropdown.highlighted]); // only the row you can see (a hidden dropdown is not a choice)
      return choose(state.selected);
    case ' ': // Space, with nothing typed: the selected card's big preview
      if (!elements.search.value && !event.altKey && !event.ctrlKey && !event.metaKey && state.entries[state.selected]) { event.preventDefault(); openBig(state.entries[state.selected]); }
      return;
    case 'Tab': event.preventDefault(); return cycle(event.shiftKey ? -1 : 1); // (Alt held: see the top)
    case 'Home': case 'End': if (!typing) { event.preventDefault(); select(key === 'Home' ? 0 : state.entries.length - 1); } return;
    case 'PageDown': case 'PageUp': event.preventDefault(); return movePage(key === 'PageDown' ? 1 : -1);
    case 'ArrowRight': case 'ArrowLeft': if (!typing) { event.preventDefault(); moveSpatial(ahead(key), 0); } return;
    case 'ArrowDown': event.preventDefault(); if (document.activeElement === elements.search && showDropdownAgain()) return; return dropdownShown() ? dropdownMove(1) : moveSpatial(0, 1);
    case 'ArrowUp': event.preventDefault(); return dropdownShown() ? dropdownMove(-1) : moveSpatial(0, -1);
    default:
      if (MODIFIERS.has(key)) { event.preventDefault(); return; }
      // Option/Alt + a key types symbols on a Mac (Option+Shift+4 is "›").
      // With Alt still down from the shortcut, that's a slip, not a search.
      if (altOnly && key.length === 1 && !elements.search.value) { event.preventDefault(); return; }
      if (document.activeElement !== elements.search && key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
        elements.search.focus(); // typing anywhere goes into the search box
      }
  }
}

// Alt+Q and Alt+W work like Alt+Tab: they open the switcher on the card before (Q) or after (W) the
// current tab, each further press while Alt is held moves on that way, and letting go of Alt switches to
// the selected tab. Alt+E opens it to stay (as do the toolbar icon and the rest): arrows, typing, the mouse,
// Enter and Esc. Pressing Alt+Q / Alt+W in an open switcher makes it an Alt+Tab one again.
function cyclePress(direction, hold = true) {
  if (hold) state.holding = true;
  cycle(direction);
}
// Alt was let go: here, or in the page before the switcher had the focus (FRAME_MESSAGE.RELEASED).
// The presses made while it was opening (handOver) come first: Alt+W, W, let go switches to the second card.
let handedOver = false, releaseWaiting = false;
function altReleased() {
  if (!state.holding) return;
  if (!handedOver) { releaseWaiting = true; return; }
  // (a workspace's closed tab selected, its only cards being those: letting go doesn't open one, Windowful tabs stays; nor
  // with a menu or a small card open meanwhile: it is for using first)
  if (state.modal || document.querySelector('.big-backdrop') || archiveOpen() || historyOpen() || bookmarksOpen() || highlightsOpen() || drawerOpen() || backupOpen() || settingsOpen() || document.querySelector('.menu, .popover')
    || elements.search.value || !state.entries.length || (state.entries[state.selected] || {}).kind === 'member') return stopHolding();
  state.holding = false;
  keysAllowed() ? choose(state.selected) : finish('cancel');
}
// Alt is no longer held but the switcher stays open: opened with Alt+Q / Alt+W it hid what needs typing
// (html.alttab: the search box, note buttons), so bring that back. A moment later, and only if still open,
// so a key that closes it at once (Esc, Enter) doesn't flash the search box first. The focus goes to the search box, unless
// a menu or a small card opened meanwhile has it (Alt+A's menu: its keys are for it).
function stopHolding() {
  state.holding = false;
  if (!document.documentElement.classList.contains('alttab')) return;
  setTimeout(() => {
    if (state.done || state.holding) return;
    document.documentElement.classList.remove('alttab');
    relayout();
    if (!state.palette && !(document.activeElement && document.activeElement.closest('.menu, .popover'))) elements.search.focus({ preventScroll: true });
  }, 60);
}

function onKeyUp(event) {
  if (state.done) return;
  if (refreshing) return whenCurrent(() => onKeyUp(event));
  // A prepared frame has the keyboard from the moment its page puts it on screen, which can be before the launch has got
  // here (the background's word of it, or the page's): Alt let go then is kept for it, as when its page saw it (RELEASED).
  if (!launched) { if (event.key === 'Alt' && takeLaunch) releaseWaiting = true; return; }
  trackAlt(event);
  if (event.key === 'Alt') altDown = false;
  if (state.modal) return;
  if (!MODIFIERS.has(event.key)) return;
  event.preventDefault();
  if (event.key === 'Alt') altReleased();
}

// ------------------------------------------------------ clickjacking guard
// A hostile page can make our iframe transparent, cover it, or move it, then
// get you to click somewhere. IntersectionObserver v2 tells us whether the
// overlay is actually visible and unobstructed; clicks are ignored unless it
// has been for a moment. A popup window can't be tampered with by a page.
let visibleSince = 0;   // when the overlay last became fully visible (0 = not visible)
let everVisible = false;
let bootedAt = 0;
// Whether the browser itself can tell if the frame is visible (IntersectionObserver v2: Chrome). Firefox can't: there
// the page's overlay host checks it and says so (FRAME_MESSAGE.VISIBLE, with the launch token).
const browserTracksVisibility = () => typeof IntersectionObserverEntry === 'undefined' || 'isVisible' in IntersectionObserverEntry.prototype;
let launchToken = null; // the overlay's launch token (only its host knows it besides us)
function watchVisibility() {
  bootedAt = performance.now();
  if (CONTEXT.mode !== 'overlay') return;
  if (!browserTracksVisibility()) {
    window.addEventListener('message', (event) => {
      const data = event.data;
      if (event.source !== window.parent || !data || data.tabazing !== FRAME_MESSAGE.VISIBLE || !launchToken || data.token !== launchToken) return;
      if (data.visible === true) everVisible = true;
      visibleSince = data.visible === true ? (visibleSince || performance.now()) : 0;
    });
    return;
  }
  try {
    new IntersectionObserver((entries) => {
      const entry = entries[entries.length - 1];
      if (entry.isVisible) everVisible = true;
      visibleSince = entry.isVisible ? (visibleSince || performance.now()) : 0;
    }, { trackVisibility: true, delay: 100 }).observe(elements.app);
  } catch {
    visibleSince = 0; // unsupported: fail closed
  }
}
function pointerAllowed() {
  if (!launched) return false;
  if (CONTEXT.mode !== 'overlay') return true;
  const ok = visibleSince > 0 && performance.now() - visibleSince >= LIMITS.POINTER_VISIBLE_MILLISECONDS;
  if (!ok) stuckFallback();
  return ok;
}
// Shown a while ago, yet Chrome has never seen the overlay as visible (something on the page covers it
// or hides it from Chrome), so every click and key would be ignored: the first one that is reopens the
// switcher in its own window instead (background.js, MESSAGE.FALLBACK).
let readyAt = 0;
function stuckFallback() {
  if (!readyAt || everVisible || state.done || document.hidden || performance.now() - readyAt < LIMITS.OVERLAY_VISIBLE_MILLISECONDS) return;
  console.warn('[Windowful tabs] the overlay is not visible to Chrome on this page: using the popup window');
  state.done = true;
  chrome.runtime.sendMessage({ type: MESSAGE.FALLBACK }).catch(() => {});
}
// Keys may act while the overlay is visible, and during the first moments
// before Chrome has reported visibility (so a quick Alt+Q flick still works).
function keysAllowed() {
  if (CONTEXT.mode !== 'overlay' || visibleSince > 0) return true;
  const ok = !everVisible && performance.now() - bootedAt < LIMITS.KEYS_GRACE_MILLISECONDS;
  if (!ok) stuckFallback();
  return ok;
}

let resizeFrame = 0;
let listening = false;
function listen() {
  if (listening) return; // (a prepared frame listens from then on)
  listening = true;
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('keyup', onKeyUp, true);
  // Alt still held from the shortcut, a character into the empty box is a slip (as in onKeyDown); one typed with
  // Option mid-word ("@" on a German Mac is Option+L) is meant.
  const altSlip = () => altDown && (state.holding || !state.query);
  elements.search.addEventListener('beforeinput', (event) => { if (altSlip()) event.preventDefault(); });
  elements.search.addEventListener('input', () => {
    mark('keystroke');
    if (altSlip() && elements.search.value !== state.query) { elements.search.value = state.query; return; } // slipped through anyway
    // '>' first: the command palette, with whatever followed it; the box keeps what it had.
    if (elements.search.value.startsWith('>')) {
      const rest = elements.search.value.slice(1).trimStart();
      elements.search.value = state.query;
      return openPalette({ from: 'switcher', text: rest, saved: state.query });
    }
    state.query = elements.search.value; state.dropdown.hidden = false; state.dropdown.highlighted = 0; state.dropdown.highlightedKey = null;
    if (!state.query.trim()) state.searchSource = 'all'; // (a new search starts with everything)
    startSearch(state.query.trim());
    if (!searchFrame) searchFrame = requestAnimationFrame(flushSearch); // once per frame, however fast the typing
  });
  elements.paletteInput.addEventListener('input', onPaletteInput);
  elements.paletteList.addEventListener('mousedown', (event) => event.preventDefault()); // keep the focus (and the caret) in the palette's box
  // A click anywhere but the search box or its dropdown closes the dropdown; a click in the box (or ↓, or typing)
  // brings it back.
  document.addEventListener('mousedown', (event) => {
    endJump(); // (the pointer, not the jump letters: a click on a card still opens it)
    if (event.target === elements.search) return showDropdownAgain();
    if (!(event.target instanceof Element) || event.target.closest('.search, .dropdown, .dropdown-sources')) return;
    if (!state.dropdown.hidden && state.dropdown.items.length) { state.dropdown.hidden = true; renderDropdown(); }
  }, true);
  elements.newTab.addEventListener('click', (event) => {
    event.stopPropagation();
    if (pointerAllowed()) openNewTab({ group: state.inGroup });
  });
  elements.sweepButton.addEventListener('click', (event) => {
    event.stopPropagation();
    if (pointerAllowed()) captureAll();
  });
  elements.starFilter.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) toggleStarFilter(); });
  elements.sort.addEventListener('click', (event) => event.stopPropagation());
  elements.sort.addEventListener('change', () => { setSort(elements.sort.value); elements.search.focus(); });
  const on = (node, handler) => node.addEventListener('click', (event) => { event.stopPropagation(); if (pointerAllowed()) handler(event); });
  on(elements.menuButton, () => openDrawer());
  on(byId('drawer-close'), () => closeDrawer());
  elements.drawerBack.addEventListener('click', (event) => { event.stopPropagation(); if (event.target === elements.drawerBack && pointerAllowed()) closeDrawer(); }); // beside it: closes it, not the switcher
  byId('drawer').addEventListener('click', (event) => event.stopPropagation());
  // the shortcuts the menu's buttons have (as the browser's own: the history, the bookmark manager)
  byId('history-button-key').textContent = IS_MAC ? '⌘Y' : 'Ctrl+H';
  byId('bookmarks-button-key').textContent = IS_MAC ? '⌘⌥B' : 'Ctrl+Shift+O';
  on(byId('settings-button'), () => openSettings(elements.menuButton));
  on(byId('whats-new-button'), () => { closeDrawer(); showWhatsNew().catch((error) => toast(translate('actionFailed'), error)); }); // (closed first: ☰ gets the focus back)
  on(byId('backup-button'), () => openBackup());
  on(byId('archive-button'), () => openArchive().catch((error) => toast(translate('errorArchiveOpen'), error)));
  on(byId('history-button'), () => openHistory().catch((error) => toast(translate('actionFailed'), error)));
  on(byId('bookmarks-button'), () => openBookmarks().catch((error) => toast(translate('bookmarksViewError'), error)));
  on(byId('highlights-button'), () => openHighlights().catch((error) => toast(translate('actionFailed'), error)));
  on(elements.keysButton, () => openShortcuts());
  on(elements.downloadsButton, () => openDownloads());
  on(byId('github-button'), () => openUrl(REPO_URL)); // a new tab, beside the page Windowful tabs was opened from
  on(elements.duplicatesButton, closeDuplicates);
  on(elements.mergeButton, () => mergeWindows(state.otherWindows));
  on(elements.closedMore, () => { state.closedMore = !state.closedMore; refresh(); });
  on(elements.openClosed, () => { const workspace = currentWorkspace(); if (workspace) openClosedMembers(workspace.id); });
  on(elements.groupLeave, leaveGroup);
  // A double-click on a window in the window list: rename it. (Its rows are drawn again on each click: one listener for all.)
  elements.windows.addEventListener('dblclick', (event) => {
    const row = event.target instanceof Element && !event.target.closest('.window-merge, .window-more') ? event.target.closest('[data-window-id]') : null;
    if (row && pointerAllowed()) windowNameEditor(Number(row.dataset.windowId), row);
  });
  // The note at the bottom waits while the pointer or the focus is on it (its Undo stays reachable).
  elements.toast.addEventListener('mouseenter', toastPause);
  elements.toast.addEventListener('focusin', toastPause);
  elements.toast.addEventListener('mouseleave', () => setTimeout(toastResume, 0));
  elements.toast.addEventListener('focusout', () => setTimeout(toastResume, 0));
  on(elements.selectAll, selectAll);
  on(elements.selectNone, clearPicks);
  on(elements.playerPrevious, () => playerCommand('previoustrack'));
  on(elements.playerToggle, () => playerCommand('toggle'));
  on(elements.playerNext, () => playerCommand('nexttrack'));
  on(elements.playerMore, openMediaList);
  // A click on empty space never closes Windowful tabs (Esc does): it is too easy to hit between the cards and the
  // header's controls. Only the palette leaves on a click beside it, as a dialog does: with it up everything
  // else is inert (or, opened with Alt+R, not shown at all).
  elements.app.addEventListener('click', (event) => {
    if (state.palette && !elements.palette.contains(event.target) && !event.target.closest('.menu, .toast') && pointerAllowed()) { if (state.palette.from === 'shortcut') finish('cancel'); else exitPalette(); }
  });
  window.addEventListener('mousemove', (event) => {
    if (!event.altKey && !event.ctrlKey && !event.metaKey) stopHolding();
  });
  // Focus left the switcher (address bar, another app...): close quietly.
  // Only once we actually had focus, so a window that opens unfocused (or a
  // focus hiccup while it opens) doesn't make the switcher vanish instantly.
  let hadFocus = document.hasFocus();
  window.addEventListener('focus', () => { hadFocus = true; altDown = false; if (document.activeElement && document.activeElement.type === 'color') asking = false; });
  window.addEventListener('blur', () => setTimeout(() => {
    if (launched && hadFocus && !asking && !document.hasFocus()) finish('blur');
  }, 80));
  // Dragging a window's edge sends a resize event per mouse move: one redraw per frame is enough.
  window.addEventListener('resize', () => {
    if (!resizeFrame) resizeFrame = requestAnimationFrame(() => { resizeFrame = 0; if (!state.done) { relayout(); settingsLayout(); } });
  });
  window.addEventListener('contextmenu', (event) => { if (menuKeyAt && performance.now() - menuKeyAt < 1000) event.preventDefault(); }); // the card's menu took that key
  elements.scroller.addEventListener('scroll', hideTip, { passive: true });
  // The second click of a double-click: the first one already acted (a tile opened its group, and the cards moved), so
  // what is under the pointer now is another card. It is not a choice.
  elements.scroller.addEventListener('click', (event) => { if (event.detail > 1 && event.target instanceof Element && event.target.closest('.card')) { event.stopPropagation(); event.preventDefault(); } }, true);
  holdForMenu(elements.scroller); // (a long touch on a card: its menu)
  setupDropZones();
  // (what is dragged over the workspaces' buttons is theirs to take or not: it never falls through to the open tabs around them)
  for (const type of ['dragenter', 'dragover', 'drop']) elements.workspaces.addEventListener(type, (event) => event.stopPropagation());
  document.addEventListener('dragend', endDrag); // (its card may be gone by then: a drop redraws the cards)
  document.addEventListener('drop', (event) => { if (!event.defaultPrevented) { event.preventDefault(); endDrag(); } }); // (a link dropped anywhere else isn't opened as a page in Windowful tabs' frame)
  for (const type of ['dragenter', 'dragover']) document.addEventListener(type, (event) => { const draggedItem = dragged(event); if (draggedItem && draggedItem.link) event.preventDefault(); });
  // Holding Alt after Alt+Q / Alt+W, the wheel steps through the tabs: down to the next card (like W), up to the one before (like Q); letting
  // go of Alt still switches. A mouse wheel moves one tab per notch; a touchpad's small scrolls add up.
  let wheelSum = 0, wheelAt = 0;
  const WHEEL_STEP = 80;
  window.addEventListener('wheel', (event) => {
    if (state.holding && event.altKey) {
      event.preventDefault();
      const deltaY = event.deltaMode === 1 ? event.deltaY * 40 : event.deltaY; // lines -> pixels
      if (Math.abs(deltaY) >= 50) { wheelSum = 0; cyclePress(Math.sign(deltaY)); return; } // a notch
      if (performance.now() - wheelAt > 250) wheelSum = 0;
      wheelAt = performance.now();
      wheelSum += deltaY;
      while (Math.abs(wheelSum) >= WHEEL_STEP) { const direction = Math.sign(wheelSum); wheelSum -= direction * WHEEL_STEP; cyclePress(direction); }
      return;
    }
    // In the overlay, a wheel over anything that can't scroll would scroll the web page underneath.
    // Every area that scrolls on its own must be listed here, or the wheel does nothing over it (the palette's list was missing once).
    if (!(event.target instanceof Element) || !event.target.closest('#scroller, .windows, .modal-back, .dropdown, .menu, .archive-body, .media-list, .settings-body, .settings-tabs, .palette-list, .big-grid, .downloads-list, .downloads-options-body')) event.preventDefault();
  }, { passive: false });

  // Only the background service worker may move the selection (content
  // scripts always have sender.tab; the worker doesn't).
  onBackgroundMessage((message, sender, respond) => {
    if (state.done || !launched || sender.id !== chrome.runtime.id || sender.tab) return; // (a prepared frame isn't open)
    if (message && message.type === MESSAGE.CYCLE) {
      whenCurrent(() => {
        endJump();
        if (typeof message.query === 'string' && message.query) { stopHolding(); fillSearch(message.query); }
        else if (message.palette === true) openPalette({ from: state.palette ? state.palette.from : 'switcher' }); // Alt+R
        else if (typeof message.show === 'string' && message.show) showAtLaunch(message.show); // (the toolbar button's menu, Alt+Shift+J on a page)
        else if (message.direction === 0) stopHolding(); // Alt+E: stay open
        else cyclePress(message.direction === -1 ? -1 : 1, message.hold === true);
      });
      respond({ ok: true });
    }
  });
  // (A prepared frame doesn't follow what changes meanwhile: its launch reads everything again.)
  chrome.tabs.onRemoved.addListener((id) => { if (!state.done && launched) forgetTab(id); }); // (another window's too: forgetTabs)
  // Groups made, renamed, recoloured, collapsed or gone, and tabs moved into or out of one, in Chrome while
  // Windowful tabs is open: read again (once for a burst).
  let groupsTimer = 0;
  const groupsChanged = () => { if (!launched) return; clearTimeout(groupsTimer); groupsTimer = setTimeout(() => { if (!state.done) reload(); }, 150); };
  if (chrome.tabGroups) for (const eventName of ['onCreated', 'onUpdated', 'onRemoved']) if (chrome.tabGroups[eventName]) chrome.tabGroups[eventName].addListener(groupsChanged);
  chrome.tabs.onUpdated.addListener((id, changes) => { if (!state.done && changes && changes.groupId !== undefined) groupsChanged(); });
  // Firefox stopped the background, unused a while, and with it went all it passes on to a framed switcher (utils/api-bridge.js):
  // open, everything is read again (which starts it again: it passes them on, and can reach this one, from then on).
  onBackgroundStopped(() => { if (launched && !state.done) { reload().catch(() => {}); refreshMedia(); } });
  // A preview saved while we are open (the current tab's, grabbed just before we opened, is stored as we
  // load): show it on its cards.
  onStorageChange((changes, area) => {
    if (!launched) return;
    if (area === 'session' && changes[KEY.MEDIA] && !state.done) refreshMedia(); // a page started, stopped or changed its media
    // The background bound a tab to a workspace, opened or closed one's tabs, changed the one in use; Settings changed one.
    if ((area === 'session' && changes[KEY.WORKSPACE_TABS]) || (area === 'local' && changes[KEY.WORKSPACES])) workspacesLater();
    if (area === 'local' && changes[KEY.FAVICONS] && IS_FIREFOX) getFavicons().then((favicons) => { state.favicons = favicons; }).catch(() => {}); // (Firefox: a site's icon kept)
    if (area !== 'local' || state.done) return;
    if (changes[KEY.HIGHLIGHTS]) refreshHighlights().catch(() => {}); // a page highlighted, or a restore: the cards' marks, the dialog
    const hit = [];
    if (changes[KEY.SNOOZED]) { getSnoozed().then((list) => { state.snoozed = list; drawLater(); }).catch(() => {}); }
    if (changes[KEY.WINDOW_NAMES]) { // a window named elsewhere, or given its name back (the background keeps what each is recognized by: no change of name)
      const names = windowNamesOf(cleanWindowNames(changes[KEY.WINDOW_NAMES].newValue));
      if (JSON.stringify(names) !== JSON.stringify(state.windowNames)) { state.windowNames = names; relabelWindows(); }
    }
    for (const [key, change] of Object.entries(changes)) {
      if (!key.startsWith('pv:') || !change.newValue || typeof change.newValue.img !== 'string' || !showsShots()) continue; // (cards without screenshots: Settings -> Cards)
      for (const id of state.urlTabs.get(key.slice(3)) || NONE) { state.previews[id] = change.newValue; state.previewPending.delete(id); hit.push(id); }
    }
    if (hit.length) drawLater(hit); // just those cards (and the window list's pictures)
  });
  // The page saw Alt let go before we had the focus (utils/overlay-host.js). A prepared frame's page can say so
  // before the launch has got here: kept for it (releaseWaiting: acted on once it has opened, handOver).
  window.addEventListener('message', (event) => {
    if (state.done || event.source !== window.parent || !event.data || event.data.tabazing !== FRAME_MESSAGE.RELEASED) return;
    if (!launched) releaseWaiting = true;
    else if (CONTEXT.mode === 'overlay') whenCurrent(altReleased);
  });
}

// ------------------------------------------------------------------- boot
// Popup window: the token is in our URL (no web page can see or frame that
// window). Overlay: the content script posts it to us after we load; the
// iframe URL carries nothing. A token for one mode is refused in the other.
function getLaunch() {
  const inFrame = window.parent !== window;
  const urlToken = new URLSearchParams(location.search).get('t');
  if (!inFrame) {
    return urlToken ? consumeLaunch(urlToken).then((launch) => (launch && launch.mode === 'window' ? launch : null)) : Promise.resolve(null);
  }
  // In a page: a prepared frame, loaded ahead and invisible. Say so to the page's overlay host, then wait
  // (for as long as it takes) for the launch of a shortcut being pressed. It comes two ways, and the first one
  // counts: straight from the background (MESSAGE.LAUNCH, to the frame prepared for that tab: fromBackground), and
  // as a token the page passes on, checked against the launch the background stored.
  return new Promise((resolve) => {
    let attempts = 0, prepareMisses = 0, standbyToken = null;
    const take = (launch) => { takeLaunch = null; window.removeEventListener('message', onMessage); resolve(launch); };
    const onMessage = async (event) => {
      const data = event.data;
      if (event.source !== window.parent || !data || typeof data.token !== 'string') return;
      if (data.tabazing === FRAME_MESSAGE.PREPARE) {
        if (!takeLaunch || data.token === standbyToken || prepareMisses > 5) return;
        const standby = await checkStandby(data.token);
        if (!standby) { prepareMisses++; return; } // (someone is guessing)
        if (!takeLaunch || data.token === standbyToken) return;
        standbyToken = data.token;
        // When the computer has a moment: preparing ahead must not slow down what is being done now.
        if (!preparing) {
          preparedFor = standby;
          preparing = new Promise((start) => { hurryPrepare = start; whenIdle(start); }).then(() => prepare(standby));
        } else if (standby.tabId === preparedFor.tabId && standby.windowId === preparedFor.windowId) {
          // A new token for the same tab: the tab is shown again (the background prepares it each time), and what
          // was drawn here may be old by now: read and drawn again once the first time is done, when the computer
          // has a moment. A launch never waits for it (it reads everything again itself: showPrepared).
          preparing.then((preferences) => { if (preferences && takeLaunch) whenIdle(() => prepareAgain(preferences)); }, () => {});
        }
        return;
      }
      if (data.tabazing !== FRAME_MESSAGE.LAUNCH || !takeLaunch) return;
      if (++attempts > 5) return take(null); // someone is guessing
      refreshing = true; // (keys pressed while its token is checked wait for it, and act once it is open)
      const launch = await consumeLaunch(data.token);
      if (!takeLaunch) return; // (the background's own word of it got here first)
      if (launch && launch.mode === 'overlay') { launchToken = data.token; take(launch); }
      else { refreshing = false; waiting.length = 0; }
    };
    takeLaunch = take;
    window.addEventListener('message', onMessage);
    onBackgroundMessage(fromBackground);
    parent.postMessage({ tabazing: FRAME_MESSAGE.STANDBY }, '*');
  });
}

// What the background says straight to a switcher frame in a page (never through the page: only the background
// sends without a tab). Listened for from the moment the frame has loaded: each can come before the frame has got
// as far as needing it.
let takeLaunch = null;          // takes a launch while the frame waits for one (getLaunch)
let launchMru = null;           // the tabs' order of use, as the background knew it at the launch (else it is read)
const shotsTaken = new Set();   // launches whose page's screenshot is taken (or given up)
const cancelled = new Set();    // launches called off
function fromBackground(message, sender) {
  if (sender.id !== chrome.runtime.id || sender.tab || !message || typeof message.launch !== 'string') return;
  if (message.type === MESSAGE.LAUNCH) {
    // To the frame prepared for that tab (its standby token checked out: preparedFor), and only while it waits.
    if (!takeLaunch || !preparedFor || message.tabId !== preparedFor.tabId) return;
    const launch = cleanLaunch(message.context, message.launch, Date.now());
    if (!launch || launch.mode !== 'overlay') return;
    consumeLaunch(message.launch).catch(() => {}); // used: the token its page passes on later opens nothing
    launchToken = message.launch;
    if (Array.isArray(message.mru)) launchMru = message.mru.filter((id) => Number.isInteger(id) && id >= 0);
    refreshing = true; // (keys wait until it is open, as while a token is checked)
    takeLaunch(launch);
  } else if (message.type === MESSAGE.SHOT) {
    shotsTaken.add(message.launch);
    if (drawn && CONTEXT && CONTEXT.token === message.launch) reveal();
  } else if (message.type === MESSAGE.CANCEL) {
    // Its page didn't show it in time, and the popup window opens instead: this one is over, unseen and silent.
    cancelled.add(message.launch);
    if (launched && CONTEXT.token === message.launch && !state.done) { state.done = true; clearTimeout(revealTimer); document.documentElement.classList.remove('revealed'); }
  }
}

// Drawn: the switcher shows itself. Until then nothing of it is seen (switcher.css html:not(.revealed)), so its
// page can put a prepared frame on screen the moment a key is pressed, before the launch has got here. Where the
// page's screenshot is being taken (CONTEXT.shot) it first waits for the background to say it is (MESSAGE.SHOT): no
// longer than the background waits itself (CONTEXT.shotBy: a screenshot that comes after that is thrown away
// there). The page puts a frame that isn't on screen yet there on READY.
let drawn = false;
let revealTimer = 0;
function tellReady() {
  if (drawn) return;
  drawn = true;
  const longest = LIMITS.SHOT_WAIT_MILLISECONDS + 40;
  const wait = CONTEXT.shot && !shotsTaken.has(CONTEXT.token) ? Math.min(longest, (CONTEXT.shotBy || CONTEXT.at + LIMITS.SHOT_WAIT_MILLISECONDS) + 40 - Date.now()) : 0;
  if (wait > 0) revealTimer = setTimeout(reveal, wait); else reveal();
}
// On screen from the next frame (`visible` marks it).
function reveal() {
  if (readyAt || state.done) return;
  clearTimeout(revealTimer);
  document.documentElement.classList.add('revealed');
  if (CONTEXT.mode === 'overlay') parent.postMessage({ tabazing: FRAME_MESSAGE.READY }, '*');
  readyAt = performance.now();
  requestAnimationFrame(() => markEnd('visible', 'launched'));
}

// ------------------------------------------------------------- prepared frame
// A frame the page's overlay host loaded ahead (invisible, inert) reads and draws everything before any key is
// pressed, once its standby token checks out (the background issued it for this tab: checkStandby). The launch
// then only picks the card to select and shows it (showPrepared), and makes sure, right after, that what it
// drew is still current. Until the launch token checks out it does nothing a page could see or use: it stays
// invisible (the host shows it only after READY, which only a launch sends), keys and clicks are ignored
// (launched), and the background's "is one open?" goes unanswered.
let launched = false;   // the launch token checked out: it may show now, and act
let preparing = null;   // prepare() under way or done (resolves to the settings it drew with), or null
let preparedFor = null; // { tabId, windowId } it is prepared for (its standby token checked out)
let hurryPrepare = null; // starts prepare() now, if it is still waiting for an idle moment
let refreshing = false; // showing a prepared frame, while it reads the tabs again: keys wait for it (waiting)
const waiting = [];
const whenCurrent = (callback) => { if (refreshing) waiting.push(callback); else callback(); };

async function applySettings(preferences) {
  setLang(preferences.lang);
  await languageLoaded(); // (its dictionary is read now: the only one of the ten this page needs, with English)
  applyAccent(preferences.accent);
  applyTheme(preferences.theme);
  applyLite(preferences.lite === true);
  applyMotion(preferences.animations !== false);
  applyNumbers(preferences.showNumbers !== false);
  applyCardLook({ ...PREFERENCES_FALLBACK, ...preferences });
  localizePage();
}
let decorated = false;
function decorate() { if (decorated) return; decorated = true; fancySelect(elements.sort); }

async function prepare({ tabId, windowId }) {
  mark('prepare-start');
  CONTEXT = Object.freeze({ sourceTab: tabId, sourceWindow: windowId, sourceState: 'normal', direction: 1, hold: false, mode: 'overlay', via: 'key', palette: false });
  const preferences = await getPreferences().catch(() => PREFERENCES_FALLBACK);
  await applySettings(preferences);
  decorate();
  listen();
  await load(preferences, { previews: false });
  searchPlaceholder();
  derive();
  await loadPreviews(firstShown());
  derive();
  state.media = await loadMedia().catch(() => []);
  elements.app.hidden = false;
  mark('render-start');
  render();
  markEnd('render', 'render-start');
  markEnd('prepare', 'prepare-start');
  if (takeLaunch) parent.postMessage({ tabazing: FRAME_MESSAGE.PREPARED }, '*'); // its page may put it on screen the moment a key is pressed
  // The rest of the previews and "Recently closed" afterwards: a launch meanwhile doesn't wait for them (it reads
  // everything again itself).
  loadPreviews(state.tabs.concat(elsewhereTabs())).then((ids) => { if (ids.length && !launched) drawLater(ids); }).catch(() => {});
  loadExtras().then(() => { if (!launched) drawLater(); }).catch(() => {});
  warmMemberFields();
  return preferences;
}

// A prepared frame whose tab is shown again: the tabs are read again and, where they differ, drawn again (still
// unseen), so a launch finds them as they are now. It stops the moment a launch arrives (takeLaunch is taken):
// the launch shows what is drawn and reads everything again itself. One at a time.
let preparingAgain = false;
async function prepareAgain(preferences) {
  if (preparingAgain || !takeLaunch) return;
  preparingAgain = true;
  try {
    const before = drawnSignature();
    await load(preferences);
    if (!takeLaunch) return;
    derive();
    if (drawnSignature() !== before) refresh();
    await loadExtras();
    if (takeLaunch) drawLater();
  } catch { /* what was drawn stays */ } finally { preparingAgain = false; }
}

// Opened from a tab outside the group Windowful tabs was inside of (you went elsewhere, in Chrome itself or by picking
// a tab outside it here): the group is left, and every way of opening shows all the cards.
function leaveGroupIfElsewhere() {
  if (state.inGroup !== null && !state.tabs.some((x) => x.id === CONTEXT.sourceTab && x.groupId === state.inGroup)) {
    state.group = null;
    setGroup(null).catch(() => {});
    derive();
  }
}
// The card to select first, as an index of state.entries (`resume`: back after capturing one tab's preview).
function firstSelection(resume = null) {
  const mru = state.mruOrder;
  // By recent use, the first Alt+W goes to the tab used just before this one, as Alt+Tab does, even when it is pinned
  // (shown first); every other step follows the cards as shown.
  const before = state.sort === 'recent' && state.inGroup === null && CONTEXT.direction > 0 ? mru.find((entry) => entry.key !== 't' + CONTEXT.sourceTab) : null;
  // The tab used before is in the current tab's own group (one tile, the one it is "on"): show that group, so Alt+W
  // lands on the tab itself, as Alt+Tab would (letting go on the tile would open the group instead).
  if (before && CONTEXT.hold && state.tileOf.has(before.key) && state.tileOf.get(before.key) === state.tileOf.get('t' + CONTEXT.sourceTab)) { state.group = before.tab.groupId; derive(); }
  const firstStep = () => { if (before) return before.key; const step = stepFrom('t' + CONTEXT.sourceTab, CONTEXT.direction); return step.leave ? stepOutOfGroup(CONTEXT.direction) : step.key; };
  // Alt+Q / Alt+W start one card before / after the current tab (in the group view, past its ends out of it),
  // Alt+E (dir 0) on the current tab itself; anything else (the toolbar icon, opening with Chrome) on the tab
  // used before it.
  const first = resume && typeof resume.key === 'string' ? resume.key
    : CONTEXT.hold ? firstStep()
    : CONTEXT.direction === 0 ? 't' + CONTEXT.sourceTab
    : mru.length > 1 ? mru[1].key : null;
  const at = first ? state.entries.findIndex((entry) => entry.key === cardKey(first)) : -1;
  if (first && at < 0) { const entry = mru.find((x) => x.key === first); if (entry && entry.section) { state.peek.add(entry.section); derive(); } }
  return Math.max(0, first ? state.entries.findIndex((entry) => entry.key === cardKey(first)) : 0);
}
// What decides how the cards look, for telling whether a prepared frame's are still current.
const drawnSignature = () => JSON.stringify([
  state.entries.map((entry) => [entry.key, entry.tab ? [entry.tab.title, urlOf(entry.tab), entry.tab.favIconUrl, entry.tab.pinned, entry.tab.discarded, entry.tab.audible, isMuted(entry.tab), entry.tab.groupId, entry.tab.active] : entry.kind,
    entry.preview ? entry.preview.t : 0, entry.tabs ? entry.tabs.length : 0]),
  Object.keys(state.stars).length, Object.keys(state.notes).length, state.snoozed.length, Object.keys(state.woken).length, Object.keys(state.changed).length, [...state.groups.values()].map((group) => [group.id, group.title, group.color, group.collapsed]),
  state.windows.map((windowEntry) => [windowEntry.label, windowEntry.count]), // (the window list: a window named meanwhile)
  Object.keys(state.unseen).length, Object.keys(state.titles).length, Object.values(state.titles).reduce((latest, name) => Math.max(latest, name.t), 0),
  state.workspace, state.workspaces.map((workspace) => [workspace.id, workspaceLabel(workspace), workspace.color, workspace.key, workspace.tabs.length]), Object.keys(state.workspaceTabs).length, // (their buttons)
  state.entries.map((entry) => (entry.tab ? usedTime(entry.tab) : '')).join(), // ("5m ago" on every card: Settings -> Cards)
]);

// The launch of a prepared frame: shown at once, as it was drawn; then read again, and drawn again if anything changed.
async function showPrepared(preparedPreferences) {
  state.holding = CONTEXT.hold;
  document.documentElement.classList.toggle('alttab', CONTEXT.hold);
  document.documentElement.classList.add(CONTEXT.mode);
  watchVisibility();
  refreshing = true;
  const drawn = drawnSignature();
  // The order of use as it is now: switching to this tab since it was drawn changed it, and Alt+Q / Alt+W start from
  // it. The background says it with the launch it tells straight (nothing to ask for then).
  const mru = launchMru || await getMru().catch(() => null);
  if (mru) { sortByUse(state.tabs, mru); sortByUse(state.workspaceOthers, mru); derive(); }
  leaveGroupIfElsewhere();
  const at = firstSelection(); // (may open a section, to select a card in it)
  if (drawnSignature() !== drawn) refresh({ keepKey: (state.entries[at] || {}).key });
  else if (CONTEXT.hold) relayout(); // (html.alttab hides the search box)
  if (CONTEXT.palette) openPalette({ from: 'shortcut' });
  else select(at, { scroll: true });
  if (CONTEXT.query) fillSearch(CONTEXT.query);
  const shownAt = CONTEXT.palette ? -1 : state.selected;
  tellReady();
  window.focus();
  (state.palette ? elements.paletteInput : elements.search).focus({ preventScroll: true });
  chrome.runtime.sendMessage({ type: MESSAGE.MEDIA_CHECK }).catch(() => {});
  checkDownloads().catch(() => {}); // the media downloader's badge: the videos the page has loaded
  try {
    const preferences = await getPreferences().catch(() => preparedPreferences);
    const settingsChanged = JSON.stringify(preferences) !== JSON.stringify(preparedPreferences);
    if (settingsChanged) await applySettings(preferences);
    const before = drawnSignature();
    const shownKey = (state.entries[state.selected] || {}).key;
    await load(preferences);
    derive();
    leaveGroupIfElsewhere(); // (a group entered since it was prepared, in a switcher over another tab)
    // Keys wait meanwhile, so the first card is still selected (unless the mouse moved on): picked again from what was just read.
    const selectedKey = state.selected === shownAt ? (state.entries[firstSelection()] || {}).key : shownKey;
    if (settingsChanged || drawnSignature() !== before || selectedKey !== shownKey) refresh({ keepKey: selectedKey });
  } catch {}
  refreshMedia();
  refreshing = false;
  if (CONTEXT.show) showAtLaunch(CONTEXT.show); // (the cards current now: the jump letters go to those there are)
  for (const callback of waiting.splice(0)) callback(); // (the keys pressed meanwhile act on it: the jump letters' too)
  loadExtras().then(() => drawLater()).catch(() => {});
  firstRun();
  healthCheck();
  await handOver();
}

// Keys pressed while it was still opening, as when it is open: Alt+E keeps it open, Alt+R opens the palette.
async function handOver() {
  if (CONTEXT.hold && CONTEXT.released) releaseWaiting = true; // (a quick tap, over before it opened: letting go is done)
  try {
    const response = await chrome.runtime.sendMessage({ type: MESSAGE.READY });
    const extra = response && Number.isInteger(response.extra) ? response.extra : 0;
    for (let i = 0; i < Math.abs(extra); i++) cyclePress(Math.sign(extra));
    if (response && response.stay === true) stopHolding();
    if (response && response.palette === true) openPalette({ from: state.palette ? state.palette.from : 'switcher' });
    if (response && typeof response.show === 'string') showAtLaunch(response.show);
  } catch {}
  handedOver = true;
  if (releaseWaiting) { releaseWaiting = false; altReleased(); }
}

// A frame (or window) launched without being prepared: everything is read and drawn now.
async function boot(resume) {
  refreshing = true; // keys, and Alt+Q / Alt+W pressed again, wait for the cards (whenCurrent)
  state.holding = CONTEXT.hold; // Alt+Q / Alt+W: letting go of Alt will switch...
  document.documentElement.classList.toggle('alttab', CONTEXT.hold); // ...and what needs typing is hidden meanwhile
  document.documentElement.classList.add(CONTEXT.mode);
  // The settings are read once, here: the language, the colours, and (load) which tabs to ask Chrome for.
  const bootPreferences = await getPreferences().catch(() => PREFERENCES_FALLBACK);
  await applySettings(bootPreferences);
  decorate();
  listen();
  watchVisibility();
  // Alt+R: the palette shows at once, before any tab is read (they fill it in as they come).
  if (CONTEXT.palette) {
    elements.app.hidden = false;
    openPalette({ from: 'shortcut' });
    tellReady();
    window.focus();
  }
  const mediaRead = loadMedia().catch(() => []); // the player's list, read alongside the tabs
  chrome.runtime.sendMessage({ type: MESSAGE.MEDIA_CHECK }).catch(() => {}); // ...and checked with the pages (the list follows)
  checkDownloads().catch(() => {});
  await load(bootPreferences, { previews: false });
  searchPlaceholder();
  if (CONTEXT.query && !resume) { state.query = elements.search.value = CONTEXT.query; startSearch(CONTEXT.query.trim()); } // (Alt+Shift+F on a page)
  if (resume) { // back after capturing one tab's preview: show what was there before
    state.query = elements.search.value = typeof resume.query === 'string' ? resume.query : '';
    state.scope = resume.scope === 'all' || Number.isInteger(resume.scope) ? resume.scope : 'all';
    state.starOnly = !!resume.starred;
    state.filter = FILTERS[resume.filter] ? resume.filter : null;
  }
  derive();
  if (!resume) leaveGroupIfElsewhere(); // (back from capturing a tab's preview: in the group view it was in)
  state.selected = firstSelection(resume);
  // The previews of what the first draw shows (reading all of them, 50 KB each, kept it waiting); the rest
  // right after it.
  await loadPreviews(firstShown());
  derive(); // (the cards' entries carry their previews)
  state.media = await mediaRead;
  elements.app.hidden = false;
  mark('render-start');
  render();
  markEnd('render', 'render-start');
  requestAnimationFrame(() => markEnd('cards', 'launched'));
  loadPreviews(state.tabs.concat(elsewhereTabs())).then((ids) => { if (ids.length) drawLater(ids); requestAnimationFrame(() => markEnd('previews', 'launched')); });
  tellReady();
  window.focus();
  (state.palette ? elements.paletteInput : elements.search).focus({ preventScroll: true });
  refreshing = false;
  if (CONTEXT.show) showAtLaunch(CONTEXT.show); // (the toolbar button's menu: "What’s new", Settings; Alt+Shift+J on a page: the jump letters)
  for (const callback of waiting.splice(0)) callback(); // (the keys pressed meanwhile act on it: the jump letters' too)
  // Then "Recently closed" and starred pages that aren't open; drawn once the opening animation is over,
  // so it doesn't restart on the cards.
  loadExtras().then(() => drawLater()).catch(() => {});
  warmMemberFields();
  if (!resume) firstRun();
  healthCheck();
  await handOver();
}

(async () => {
  // Anything that loads this page without the token the background just issued (e.g. a website framing it)
  // shows nothing and acts on nothing (a prepared frame has drawn the tabs, invisible, but stays inert).
  const launch = await getLaunch();
  if (!launch) return;
  mark('launched');
  if (hurryPrepare) hurryPrepare();
  const preparedPreferences = preparing ? await preparing.catch(() => null) : null;
  const resume = launch.resume ? await takeResume().catch(() => null) : null; // (only a launch that says there is a note reads it)
  if (cancelled.has(launch.token)) return;
  CONTEXT = launch;
  launched = true;
  if (preparedPreferences && !resume && preparedFor && launch.sourceTab === preparedFor.tabId && launch.sourceWindow === preparedFor.windowId) return showPrepared(preparedPreferences);
  return boot(resume);
})();

// For the unit tests (tests/): everything above, by name. Nothing in the extension imports this file.
export {
  CONTEXT, byId, elements, IS_MAC, state, ICON, urlOf, favicon, hostOf, makeElement, load, loadExtras, loadStarPreviews, hashOf,
  loadClosed, closedFor, fieldIndex, fieldOf, typoDistance, typoMemo, typoNear, inOrder, wordScore, scoreWord,
  searchScore, matches, queryWords, fieldHit, matchTier, highlight, highlightSpan, isStarred, siteOf, byTitle,
  windowRank, FILTERS, SORTERS, STATUS, statusText, tabStatus, pageStatus, sectionsFor, deriveSearch, derive, GRID_GAP, CARD_SIZES, cardWidth, renderWindows,
  windowTag, thumbFor, starButton, canCapture, captureButton, DAY_MILLISECONDS, tabAge, renderCard, buildCard, cardFor, cardSignature, entryOf, finishCard,
  onMiddleClick, dropdownMiddleClick, renderSection, renderTools, render, renderCount, tipTruncated, setTop, toTop, refresh, select, stepKey,
  cycle, selectKey, moveSpatial, cardToward, toggleSection, setSort, setFilter, toggleStarFilter, star,
  captureOne, setScope, cycleScope, finish, choose, closeTab, forgetTab, pickBox, pick, pickPool,
  selectAll, clearPicks, targets, ACTIONS, renderActions, renderDuplicatesBar, duplicatesView, toastTimer, toast,
  undoRecord, pushUndo, undoLast, reopenAt, reload, closeMany, copyText, copyLinks,
  moveToNewWindow, googleUrl, asUrl, openFromBox, DROPDOWN_MAX, DROPDOWN_SOURCES, loadMarks, historyEntryOf, loadHistory, historyTimer,
  searchHistory, historyMemo, historyItems, urlKeys, urlKey, bigHits, fullTimer, scoreBig, fullPass, NONE, dropdownRows,
  firstRows, keptField,
  searchFrame, flushSearch, dropdownShown, dropdownMove, dropdownHighlight, dropdownPictures, dropdownPicture, renderDropdown, dropdownActivate,
  restoreClosed, openPage, mergeWindows, snoozeChoices, whenLabel, snoozeMenu, snoozeTabs, unsnooze, drag,
  windowNumber, defaultWindowLabel, windowLabel, windowChoices, windowChoicesMemo, goToWindow, windowActions, windowRow, windowMenu, windowNameEditor, nameWindow, relabelWindows, closeWindow, reopenWindow, byIndex, windowStrip, tabsBeside, closeBeside, arrangeWindow, restoreOrder, NUDGE_RUN_MILLISECONDS, queueStripMove, nudgeEntry, stepTab, stepGroup, tabToEdge, moveTabsAlong, moveTabsToEdge, splitWindow, sortedStrip, sortWindowTabs, siteClusters, sourceClusters, groupWindowSites, linkTabs, copyWindowLinks, copyAllLinks, undoToast,
  clearDrop, dropAfter, dragToMove, dragToOpen, cardDrop, openDropped, moveToWindow, startDrag, endDrag, moveTabs, moveGroup, addToGroup, groupFlags, sleepTabs, pinTabs, muteTabs, duplicateUrls, duplicates, closeDuplicates,
  isMuted, audioBadge, togglePin, toggleMute, reloadTab, duplicateTab, loadArchived, archiveTabs, unarchive,
  openArchived, archiveOpen, openArchive, archiveCard, dropArchived, archivedBehind, archiveSelect, closeArchive, archiveKey,
  viewKey, backupOpen, openBackup, closeBackup, exportBackup, importBackup, backupKey, BACKUP_KINDS, drawerOpen, openDrawer, closeDrawer, drawerKey, viewBack, viewDialog, historyOpen, openHistory, moreHistory, historyItem, historySelect, closeHistory, removeHistory, historyMenu, historyKey, HISTORY_PAGE, deleteButton, findHistory, searchField,
  refreshHistory, setHistoryLayout, historyPick, agoShort, agoTag, showTip, historyMoreFrom, historyForgetSite, dayLabel, confirmDialog, fetchHistory,
  bookmarksOpen, openBookmarks, closeBookmarks, drawBookmarks, bookmarksViewRows, bookmarksViewSelect, bookmarksViewToggle, bookmarksViewPick, bookmarksViewDelete, bookmarksViewEdit, bookmarksViewMenu, bookmarksViewKey, bookmarksViewNote, webAddress, bookmarkNoteOf, reloadBookmarks,
  bookmarksViewMove, bookmarksViewSort, bookmarksViewNudge, bookmarksViewOpenAll, bookmarksViewImportStars, bookmarksViewFilter, bookmarksViewFind, bookmarksViewOpenSiblings, bookmarksViewMoveDialog,
  quickActions, noteOf, paintNote, noteButton, TIP_DELAY_MILLISECONDS, DATE_TIP_DELAY_MILLISECONDS, tipTimer, noteTip, hideTip, notePopover, bigEntry,
  JUMP_LETTERS, jumpLabels, labelJump, startJump, endJump, paintJump, jumpLetter, jumpKey, jumpTo, topLayer, customTitle, tabTitle, namedTier, renameTab, nameTab, isUnseen, everyTab, sleepOthers, muteOthers, LINKS_CONFIRM, LINKS_WHERE, openLinksDialog, openLinks,
  userBusy, fileLinksOpen, offerUndoLeft,
  openBig, closeBig, closePops, menu, fancySelect, asking, keyLabel, paragraph, button, showDialog, closeDialog,
  whenTapMode, keyRows, ALT, TOUR_ALL, TOUR, tourAt, tourStep, placeTour, endTour, openUrl, reviewDone,
  WHATS_NEW_MAX, loadReleases, RELEASE_HEADINGS, releaseDay, showWhatsNew, releaseBlock, releaseList, markdownNodes, scrollNotes, SHOWN_AT_LAUNCH, showAtLaunch,
  showDuplicates,
  DOWNLOAD_DEFAULTS, downloader, mediaFiles, downloadsOpen, readDownloadSettings, saveDownloadSettings, checkDownloads, paintDownloadsButton, openDownloads, buildDownloads, loadDownloads, probeDownloads, pollRecording,
  visibleDownloads, selectedDownloads, renderDownloads, downloadRow, tickDownloads, downloadRowMenu, copyDownloadLinks, deepSearch, recorder, sendDownloads, variantFor, openDownloadOptions, closeDownloadOptions,
  showDownloadsAtLaunch, runPendingLink, selectDownloads, invertDownloads, saveDownloadList, hideDownloads, copyDownloadName, downloadsKindsKey, downloadsKey, downloadsListKey, lengthText, saveFile,
  SUBMENU_SWITCH_MILLISECONDS, SUBMENU_AIM_SLACK, aimingAt, browserMenusTip, nameNewWorkspace, saveWindowAsWorkspace, paintWhatsNewDot,
  goReview, askStep1, askStep2, askLater, showAlert, requestHostAccess, missingPreviews, updateSweepButton,
  plainCaptureError, healthCheck, lightMediaQuery, themePreference, applyTheme, openSettings, closeSettings, settingsOpen, settingsSelect, settingsTabKey, settingsLayout, settingsKey, settingsPanes,
  settingsCommands, settingsDetach, commandRow, keyCaps, COMMANDS, BROWSER_PAGES, browserPage, openShortcutSettings, SETTINGS_NARROW_WIDTH, SETTINGS_CATEGORIES, shortcutSections, firstRun, dialogKey, MODIFIERS,
  browserTracksVisibility, launchToken, altDown, trackAlt, onKeyDown, cyclePress, altReleased, stopHolding, onKeyUp, visibleSince, everVisible, bootedAt,
  timings, prepare, prepareAgain, showPrepared, reveal, tellReady, shotsTaken, cancelled, fromBackground, sortByUse, rangeIds, pageTier, paletteMedia, showDropdownAgain, movePage, dialogSubtitle, ACCENT_NAMES, boot, firstSelection, drawnSignature, applySettings, isLite, applyLite, readPreviews, MANY_CARDS, MANY_CARDS_WIDTH, watchVisibility, pointerAllowed, readyAt, stuckFallback, keysAllowed, listen, getLaunch, syncCombo, focusMark,
  refocus, mouseOnly, toastAction, toastUndo, tipHide, hideTipSoon, updateInert, TABBABLE, tabbables, focusLayer,
  keepFocusIn, menuKeyAt, cardMenu, dialogBack, svgTemplates, svgOf, PREFERENCES_FALLBACK, loadPreviews, FIRST_PREVIEWS,
  SUBMENU_DELAY_MILLISECONDS, TYPE_AHEAD_MILLISECONDS, MENU_INSET, menuChain, focusMenu, menuPanel, foldLabel, menuItem, keyHint, openSubmenu, closeSubmenu, placeSubmenu, starItem, noteItem, copyItem, snoozeItem, tabMenuItems, groupMenuItems, groupMoveItems, closedMenuItems, memberMenuItems, snoozedMenuItems, starMenuItems, moreActionItems, snoozeItems, groupItems, moveItems, sortItems, moveMemberItems,
  firstShown, loadSnoozePreviews, shots, shotImage, redrawCards, redraw, topOf, cardList, selectedCard, cardAt,
  drawLater, duplicateMemo, duplicateIds, resizeFrame, relayout, switchToTab, currentMedia, mediaPreview, mediaPictures, mediaPicture,
  loadMediaPreviews, DOUBLE_PRESS_MILLISECONDS, paintToggle, playerSignature, renderPlayer, renderMedia, mediaLoading, refreshMedia, mediaCommand, playerCommand,
  pickMedia, goToMedia, mediaOrder, openMediaList, renderMediaList, mediaRow, mediaButton,
  previewBatch, gridColumns, deriveHits, markHits, preference, wokenTag, pinnedBadge, headButtons, layoutHeader, NARROW_WIDTH, TIGHT_WIDTH,
  toastRun, toastPause, toastResume, placeToast, toastLeft, moveBack, UNDO_SESSION_MILLISECONDS, localInput, snoozePicker, extendPick,
  applyLines, searchPlaceholder, shortcutGroups, openShortcuts, ICON_TIPS,
  showsShots, readCardPreviews, rowCards, allButtonsShown, closeButtonShown, quickPlace, usedTime, usedTag, noteFirstLine, noteLine, groupEdge, asleepBadge, applyCardLook, CARD_STYLES, COMPACT_GRID_GAP, gridGap, LONG_PRESS_MILLISECONDS, LONG_PRESS_TOLERANCE, heldForMenu, holdForMenu,
  searchFor, foundFor, foundMemo, searchText, renderSearch, dropdownTitleRow, dropdownRowElement, openNewTab, captureAll, startSearch, setTheme,
  PALETTE_SOURCES, PALETTE_TYPED_MAX, PALETTE_USEFUL, ZOOMS, sourceTabInformation, sourceTab, sourceEntry, tabName, isWeb, staleTabs, otherTabs, chromePage,
  PALETTE_ACTIONS, PALETTE_BY_ID, paletteActions, inEnglish, actionFields, paletteItems, PALETTE_ICON, paletteActionRow, paletteQuickRow,
  lookups, lookupItem, paletteLookupRow, paletteFrame, renderPalette, paletteHighlight, paletteMove, openPalette, exitPalette, paletteRun, copyQuick, runAction,
  paletteKey, onPaletteInput, nextZoom, zoomTab, toggleFullscreen, PALETTE_KEY, dropFrom,
  PALETTE_PREFIXES, WEB_KEYWORDS, PALETTE_RESERVED, paletteQuery, paletteWebItem, paletteAllActions, paletteActionName, eventCombo, paletteCombos, paletteComboOwner,
  paletteStartItems, paletteHelpItems, paletteShortcutRows, paletteRowPage, paletteMenuItems, paletteRowMenu, renderPaletteScopes, choosePaletteScope, renderPaletteFoot,
  applyPaletteLook, paletteMoveTo, paletteCopyText, togglePalettePin, removePaletteKey, startPaletteRecording, recordPaletteKey, paletteHistoryStep, setPaletteText,
  siteField, siteTag, searchPages, sourceOn, renderSources, setSearchSource, cycleSearchSource, tabScore, pageMatches, searchWords, ROW_SOURCES, PAGE_ROWS,
  rowSources,
  currentWorkspace, pageInWorkspace, shiftAltKey, renderWorkspaces, switchWorkspace, workspaceKey, changeWorkspaces, editWorkspace, deleteWorkspace, workspaceMenu, workspaceActions, workspaceEditor, fillSearch,
  workspaceMembership, askWorkspaces, workspaceInUse, workspacesLater,
  workspaceById, workspaceLabel, closedInWorkspace, takeWorkspaces, readWorkspaces, memberEntryCache, memberEntry, closedMemberList, loadMemberPreviews, memberPreviewsLater, removeMemberCard, workspaceTag, listOf, joinedTag, workspaceTagSignature,
  workspaceSummary, workspaceChip, workspaceMoreButton, renderOpenClosed, renderWorkspaceEmpty, memberTabsOf, showWorkspace, openWorkspaceWindow, previousWorkspace, adding, pageOfEntry, addables, droppedOn, addToWorkspaceItems, addToWorkspaceMenu,
  addSelectedToWorkspace, addToWorkspace, removeFromWorkspace, keepInWorkspace, workspaceItemsOf, moveMember, openMembers, openClosedMembers, workspaceToWindow, sleepWorkspace, closeWorkspace, workspaceMenuItems, menuGroups,
  newWorkspaceMenu, newWorkspaceItems, workspaceDraft, newWorkspaceForm, WORKSPACE_EMOJIS, workspaceForm, createWorkspace, duplicateWorkspace, moveWorkspace, dropWorkspace, memberSignature, signatureOf,
  openEditors, openRules, workspaceSettings, editorSignature, workspaceEditorBody, memberRow, redrawWorkspaceEditor, refreshWorkspaceEditors,
  memberRemoveHeld, MEMBER_PAUSE_MILLISECONDS, MEMBER_AGAIN_MILLISECONDS, putMembersBack, rowAddables, freeColor, closeWorkspaceHere, closePopsFirst, MENU_KEYS,
  focusWorkspaceEditor, focusFirstWorkspaceEditor, settingsFocusMark, settingsFocusFind,
  elsewhereTabs, elsewherePreviews, elsewherePreviewsLater, windowTagLabel, lookIntoWorkspace, drawWorkspace, renderWorkspaceNote, stepWorkspace, WORKSPACE_LIST_FROM, workspaceBarParts, placeWorkspaces, showShownWorkspace, fadeStrip, stripWheel, workspaceListMenu, askDeleteWorkspace, deleteAnchor, endClosedLook, saveEditorsNow, restoreWorkspace, moveBackToWorkspace, menuPrompt, workspaceMoveItems,
  forgetTabs, dropTab, isUpdated, localRelated, showRelated, leaveRelated, relatedTag, renderRelatedBar, selectOpener, keyedEntry, siteTabs, groupTabs, groupSite, oldTabs, LEARNED_MIN, frecency, announceTidied,
  groupTiles, cardKey, stepFrom, stepOutOfGroup, GROUP_COLORS, groupColor, groupName, renderGroupCard, renderGroupBar, showsTab, enterGroup, leaveGroup,
  cardName, cardTabs, tickChanged, regroup, reopenPage, groupFor, closedQuick, reopenInWindow, reopenBehind, snoozeClosed, archiveClosed, forgetClosed, afterClosedChange, ungroup,
  pageOf, markFolders, bookmarkDialog, noteBits, groupTag, groupMenu, newGroup, editGroup, groupEditor, ungroupTabs, groupToWindow, collapseGroup, sourceGroup, groupEntry, openBigGroup, nextColor,
  highlightCountOf, highlightMark, highlightsOpen, openHighlights, highlightGroups, drawHighlights, highlightsGroup, highlightsRow, highlightsSelect, highlightsColor, openHighlightAt, highlightsNote,
  highlightCopy, highlightsMarkdownOf, highlightsCopy, highlightsSave, deleteHighlight, refreshHighlights, closeHighlights, highlightsKey,
};
