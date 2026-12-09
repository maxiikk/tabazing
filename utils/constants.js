// Shared names and limits used by the background worker and the switcher UI.
import { uiLang } from './i18n.js';
import { IS_FIREFOX } from './browser.js';
// (hotkey.js and media-relay.js are classic content scripts and can't import this, so they
// repeat MESSAGE.HOTKEY / MESSAGE.ALT_DOWN / MESSAGE.MEDIA as string literals. Keep them in sync.)

export const MESSAGE = Object.freeze({
  HOTKEY: 'tabazing:hotkey', // content script -> background: user pressed Alt+Q / W / E in a page: { dir, hold }, or Alt+R: { palette: true }
  ALT_DOWN: 'tabazing:alt-down', // content script -> background: Alt went down in a page (a shortcut may follow: its screenshot is taken now)
  CYCLE: 'tabazing:cycle',   // background -> open switcher: move selection ({ dir, hold }), or show the command palette ({ palette: true })
  READY: 'tabazing:ready',   // switcher -> background: UI loaded, send queued moves
  CLOSED: 'tabazing:closed', // switcher -> background: UI closed (with reason)
  SWEEP: 'tabazing:sweep',   // switcher -> background: capture previews of every tab now
  SWEEP_CANCEL: 'tabazing:sweep-cancel', // sweep window -> background
  CAPTURE_ONE: 'tabazing:capture-one', // switcher -> background: show one tab for a moment and capture it
  FLYOUT_DONE: 'tabazing:flyout-done', // first-run flyout dismissed (content script -> background)
  NUDGE: 'tabazing:nudge',   // "use Alt+Q" toast answered (content script -> background): { act: 'try'|'ok'|'never' }
  OPENED: 'tabazing:opened', // switcher -> background: it opened (the nudge keeps quiet for a while after)
  SLEEP: 'tabazing:sleep',   // switcher -> background, as it closes: unload these tabs ({ tabIds })
  FALLBACK: 'tabazing:fallback', // overlay -> background: Chrome never saw it as visible (clicks would be ignored): use the popup window
  MEDIA: 'tabazing:media',   // content script (media-relay.js) -> background: a frame's playing media changed: { state: JSON string }
  MEDIA_CHECK: 'tabazing:media-check', // switcher -> background, as it opens: ask the tabs with media what they play now
  LAUNCH: 'tabazing:launch', // background -> the prepared switcher frame of a tab, straight (not through its page): show now ({ tabId, launch: token, context, mru })
  SHOT: 'tabazing:shot',     // background -> switcher: the page's screenshot is taken (or given up), so it may show itself ({ launch: token })
  CANCEL: 'tabazing:cancel', // background -> switcher: its launch is called off (its page didn't show it in time: the popup window is used): { launch: token }
  LOOKUP: 'tabazing:lookup', // switcher -> background: today's exchange rates ({ what: 'rates' }), the weather now ({ what: 'weather', place, lang }), places by name ({ what: 'places', query, lang }), or a forecast ({ what: 'forecast', place, units, keep })
  PAGE_TEXT: 'tabazing:page-text', // content script (hotkey.js) -> background: the text the page shows ({ text }); answered { more: false } when it isn't wanted
  PAGE_KEY: 'tabazing:page-key', // content script (hotkey.js) -> background: a shortcut on a web page ({ action: 'copy' | 'copied' | 'star' | 'pin' | 'mute' | 'duplicate' | 'last' | 'site' | 'jump' | 'workspace' | 'workspace-add' | 'workspace-previous' | 'workspace-next-in-order' | 'workspace-previous-in-order' | 'tool', key?, tool? (a page tool: Ctrl+Alt with a letter), ok? })
  PAGE_TOAST: 'tabazing:page-toast', // background -> a page's top frame (hotkey.js): show this short note ({ text, dir, lang })
  CHOICE: 'tabazing:choice',  // switcher -> background: a search result was chosen for these words ({ typed, key }): the search learns it (utils/choices.js)
  RELATED: 'tabazing:related', // switcher -> background: the open tabs whose text names this tab's pull request, work item... or that this one's names ({ tabId }), answered { related: [{ tabId, why }] }
  FIND_TEXT: 'tabazing:find-text', // switcher -> background: the tabs whose text has these words ({ query }), answered { found: [{ tabId, hits, snippet }] }
  // switcher -> background: switch to a workspace, open, close, put to sleep or change its tabs (utils/workspace-tabs.js):
  // { action, id, memberIds?, tabIds?, pages?, where?: 'auto'|'new'|'current', windowId?, sourceTabId?, focus? }, answered { ok, opened?, tabId?, error?, ... }
  WORKSPACE: 'tabazing:workspace',
  // switcher -> background: the media downloader (utils/media-downloads.js): { action: 'find' | 'probe' | 'download' | 'search' | 'record', tabId, ... }
  MEDIA_FILES: 'tabazing:media-files',
  MEDIA_FOUND: 'tabazing:media-found', // content script (media-relay.js) -> background: what a page's deep search found ({ report: JSON string })
  // page highlights (utils/highlights.js): highlight-hook.js and highlighter.js -> background ({ action: 'load' | 'state' | 'add' | 'update' | 'remove' | 'restore' | 'note', ... }),
  // the switcher -> background ({ action: 'open', url, id }), and background -> highlighter.js ({ action: 'focus' | 'panel' | 'highlight', ... })
  HIGHLIGHT: 'tabazing:highlight',
  // sticky notes (utils/sticky-notes.js): sticky-notes.js -> background ({ action: 'state' | 'add' | 'update' | 'remove' | 'restore' | 'hide', ... }), the switcher -> background
  // ({ action: 'open', url, id }), and background -> sticky-notes.js ({ action: 'add' | 'refresh' | 'toggle' | 'reveal', ... })
  STICKY_NOTES: 'tabazing:sticky-notes',
  // drawings on pages (utils/drawings.js): draw.js -> background ({ action: 'state' | 'save' | 'hide', ... }), and background -> draw.js
  // ({ action: 'refresh' | 'toggle' })
  DRAW: 'tabazing:draw',
  // the Form filler's saved sets (utils/form-sets.js): form-filler.js -> background ({ action: 'save' | 'update' | 'duplicate' | 'remove' |
  // 'restore' | 'options', ... }, each answered { sets }: those of the page, and 'remove' also { removed } for its Undo)
  FORM_FILLER: 'tabazing:form-filler',
  // Site CSS & JS (utils/site-code.js): site-code.js -> background ({ action: 'state' | 'save' | 'remove' | 'restore' | 'toggle' |
  // 'run' | 'setup' | 'manager', ... }, answered { rules, scripts }: the rules of the page and whether scripts can run), the manager
  // page -> background ({ action: 'sync' | 'edit' | 'status' }), background -> site-code.js ({ action: 'error', error }: a rule's
  // script failed in this tab)
  SITE_CODE: 'tabazing:site-code',
  // a rule's script that failed, from the user script world: { type, rule, message, line, column } (runtime.onUserScriptMessage)
  SITE_CODE_ERROR: 'tabazing:site-code-error',
  // Request rules and throttling (utils/request-rules.js, utils/throttling.js): the manager page -> background ({ action: 'status' |
  // 'sync' | 'validate', rule | 'clear-hits' }), the manager, the switcher and the network inspector -> background ({ action:
  // 'manager', tabId, block } opens the manager, { action: 'throttled' } the tabs throttled now, { action: 'throttle' |
  // 'unthrottle', tabId, settings? })
  REQUEST_RULES: 'tabazing:request-rules',
  // the JSON viewer: hotkey.js -> background ({ action: 'found' }: this top frame shows a JSON document), which then puts
  // json-viewer.js in it with its texts (unless Settings -> Behaviour -> JSON viewer is off)
  JSON_VIEWER: 'tabazing:json-viewer',
  // The page tools (page-tools.js, run in a page on demand): switcher -> background { action: 'start', tool: one of MENU_PAGE_TOOLS, tabId }
  // or { action: 'palette', tabId } (the colours the page uses, answered { colors }); page -> background { action: 'capture' } (the visible part of
  // the page, answered { image: PNG data: URL }), { action: 'picked', color: '#RRGGBB' } (the switcher opens on it), { action: 'open', url },
  // { action: 'save', image: PNG data: URL } (a screenshot downloaded, answered { ok })
  PAGE_TOOLS: 'tabazing:page-tools',
  // Live reload (utils/live-reload-tabs.js): the switcher -> background { action: 'start', tabId, mode: 'files' | 'interval', seconds }
  // (answered { ok }), { action: 'stop', tabIds? } (none: all), { action: 'list' } (answered { reloads: KEY.LIVE_RELOADS });
  // live-reload.js -> background { action: 'stop' } (its Stop button)
  LIVE_RELOAD: 'tabazing:live-reload',
  // Site data (utils/site-data.js): the switcher -> background { action: 'read' | 'set' | 'remove' | 'clear', tabId, kind?, name?, value?, domain?, path? }
  SITE_DATA: 'tabazing:site-data',
  // Page errors (utils/page-errors.js): error-relay.js -> background { action: 'report', report: JSON } (its page's errors, the
  // same name as error-hook.js's DOM event); the switcher -> background { action: 'list' | 'on' | 'clear', on?, tabIds? }
  PAGE_ERRORS: 'tabazing:page-errors',
  // Broken links (utils/link-check.js): the switcher -> background { action: 'collect' | 'mark', tabId, urls?, focus? } or { action: 'check', url }
  LINK_CHECK: 'tabazing:link-check',
  // Time on sites (utils/usage.js): the switcher -> background { action: 'flush' | 'focus-start' (minutes) | 'focus-end' | 'delete-site' (site) |
  // 'delete-all' }; the "Time’s up" page (limit.js) -> background { action: 'limit-state' | 'limit-more' | 'limit-ignore' | 'focus-end', site }
  USAGE: 'tabazing:usage',
  // switcher -> background: the watched pages (utils/page-watch.js): { action: 'read', url, selector } (what the part says now:
  // { ok, text, found, via }), { action: 'check', id }, { action: 'check-all' }, { action: 'pick', tabId?, url?, draft } (pick a part in the page)
  WATCH: 'tabazing:watch',
  WATCH_PICKED: 'tabazing:watch-picked', // the element picker in a page (utils/watch-picker.js) -> background: { selector, label, preview } or { cancel: true }
  WATCH_PARSE: 'tabazing:watch-parse', // background -> its offscreen document (offscreen.js): the text of this HTML ({ html, selector }), answered { text, title }
  OFFSCREEN_CHIME: 'tabazing:offscreen-chime', // background -> its offscreen document (offscreen.js): play the chime of a finished download, answered once it has
  // background -> the page that runs turbo downloads (offscreen.js; Firefox: the background itself): { command: 'start' | 'stop' | 'release' | 'limit' | 'list', job?, settings?, id?, reason? }
  TURBO_HOST: 'tabazing:turbo-host',
  // that page -> background: how a turbo download goes ({ report: { id, kind, ... } }: utils/turbo-host.js)
  TURBO_REPORT: 'tabazing:turbo-report',
  // background -> the page that records live streams (offscreen.js; Firefox: the background itself): { command: 'start' | 'stop' | 'release' | 'list', job?, id?, reason? }
  RECORD_HOST: 'tabazing:record-host',
  // that page -> background: how a recording goes ({ report: { id, kind, ... } }: utils/record-host.js)
  RECORD_REPORT: 'tabazing:record-report',
  // media-relay.js -> background: what media-hook.js saw in the page's own world ({ report: JSON }: { v, drm: [key systems] } the copy
  // protection the page asked for; { v, cues: [{ id, language, label, kind, text }] } the subtitles a video showed)
  MEDIA_PAGE: 'tabazing:media-page',
  // download-toast.js -> background: a note's button was pressed ({ action: 'open' | 'show' | 'retry' | 'restart' | 'resume' | 'cancel' | 'manager', ids })
  DOWNLOAD_TOAST_ACTION: 'tabazing:download-toast-action',
  // download manager page / switcher -> background: the browser's downloads (utils/download-watch.js): { action: 'retry' | 'again', id }, answered { ok, id? };
  // and the manager's own (utils/download-center.js): { action: 'add' | 'retry-failed' | 'turbo-pause' | 'turbo-resume' | 'turbo-cancel' | 'record-stop' | 'record-cancel' | 'record-remove' | 'plan-add' | 'plan-update' | 'plan-remove' | 'plan-start' | 'plan-pause', ... }
  DOWNLOADS: 'tabazing:downloads',
  // content scripts (snippets.js, snippet-insert.js) and the switcher -> background: text snippets (utils/snippets.js):
  // { action: 'expand' | 'picker' | 'insert' | 'target' | 'insert-later', ... }
  SNIPPET: 'tabazing:snippet',
  // The link preview (link-preview.js, markup/peek.html, background: utils/link-preview-tabs.js). A page's frame:
  // { action: 'warm' | 'open' | 'close' }; the frame shown in a preview, to its peek page: { action: 'page' | 'navigate' | 'key',
  // nonce }; the peek page: { action: 'claim' | 'tab' | 'background' | 'window' | 'off', token }; the switcher: { action: 'open', url, tabId }
  LINK_PREVIEW: 'tabazing:link-preview',
  // background -> a page's top frame (link-preview.js): show this link's preview ({ url, token, page }), or close it ({ close: true })
  LINK_PREVIEW_SHOW: 'tabazing:link-preview-show',
  // photo editor page -> background: the picture it was opened for, fetched by the background ({ action: 'take', key }),
  // answered { ok, file: the studio-handoff key } or { ok: false, reason: 'too-large' | 'unreadable' | 'gone' }
  PHOTO_EDITOR: 'tabazing:photo-editor',
  // switcher -> background: the updater (utils/update-check.js): { action: 'state' | 'check' | 'first-open' | 'skip' | 'snooze' |
  // 'changelog' | 'helper' | 'store-update' | 'reload' | 'open-window', ... }
  UPDATE: 'tabazing:update',
  // switcher / download manager page -> background: galleries across pages (utils/gallery-crawl.js): { action: 'start' | 'cancel' |
  // 'get' | 'list' | 'remove' | 'pick' | 'draft', ... }
  GALLERY: 'tabazing:gallery',
  // background -> offscreen.js (Chrome): a gallery's page read ({ html, url, selector, videos }), answered { items, next }
  GALLERY_PARSE: 'tabazing:gallery-parse',
  // the element picker in a page (utils/watch-picker.js) -> background: the Next button picked for a gallery ({ selector } or { cancel: true })
  GALLERY_PICKED: 'tabazing:gallery-picked',
  // auto-rules-watch.js -> background: { action: 'hello' } (answered { rules }) | { action: 'candidates', items };
  // switcher / download manager page -> background: { action: 'test' | 'run' | 'toggle-site' | 'draft' | 'site', ... };
  // background -> auto-rules-watch.js: { action: 'scan' } (answered { items })
  AUTO_RULES: 'tabazing:auto-rules',
});

// Messages between the overlay iframe and the content-script code that hosts it.
// RELEASED: the page saw Alt let go (Alt+Q / Alt+W were held) before the switcher had the focus.
// STANDBY: the switcher frame has loaded and waits for a launch (it is prepared ahead, invisible).
// PREPARE: the host passes on its standby token: with it, the frame reads and draws the tabs ahead, still invisible.
// VISIBLE: the host says whether the frame is really what the page shows (with the launch token), where the browser can't
// tell the frame itself (Firefox has no IntersectionObserver v2): the switcher's clickjacking guard goes by it there.
// PREPARED: the frame has drawn the tabs ahead: at a launch the host puts it on screen at once, without waiting for READY.
export const FRAME_MESSAGE = Object.freeze({ LAUNCH: 'launch', READY: 'ready', CLOSE: 'close', RELEASED: 'released', STANDBY: 'standby', PREPARE: 'prepare', VISIBLE: 'visible', PREPARED: 'prepared' });

export const KEY = Object.freeze({
  MRU: 'mru',                 // number[] tab ids, most recent first
  BOOT_AT: 'bootAt',          // storage.session: when this browser session started (set on onStartup)
  PREVIEW_CLEANUP: 'pvclean',   // storage.local: when preview cleanup last ran
  SLEPT: 'slept',             // storage.session: number[] ids of tabs we saw Chrome discard in this browser session
  CLOSED_LOG: 'closedlog',    // storage.local: [{ url, title, favIconUrl, closedAt }] tabs closed in the last 7 days
  SHARP_INDEX: 'pvhdidx',     // storage.local: { [normalizedUrl]: { t, n, s } } like PREVIEW_INDEX, for the sharp copies
  PREVIEW_INDEX: 'pvidx',     // storage.local: { [normalizedUrl]: { t, n, s } } captured-at, size, and when an open tab last had this URL
  ONBOARD: 'onb',             // storage.local: { at, flyout, tour, seen } first-run flags; seen: the version whose notes “What’s new” showed last
  REVIEW: 'rv',               // storage.local: { since, opens, soft, lastSoft, asks, lastAsk, done } review-prompt counters (never sent anywhere)
  CAPTURE_DIAGNOSIS: 'capdiag',         // storage.session: { t, stage, msg, host } outcome of the last preview attempt
  SWEEP: 'sweep',             // storage.session: { running, done, total, startedAt } progress of "Capture all previews" (startedAt: when the run began)
  WOKEN: 'woken',             // storage.session: { [tabId]: wokeAt } snoozed tabs reopened and not yet looked at
  SNOOZED: 'snoozed',         // storage.local: [{ id, url, title, at, windowId, pinned, t }] tabs closed for now, reopened at `at`
  NOTES: 'notes',             // storage.local: { [normalizedUrl]: { u, n, t } } notes the user wrote on tabs
  TITLES: 'titles',           // storage.local: { [normalizedUrl]: { u, n, t } } names the user gave tabs (shown instead of their pages' titles)
  BOOKMARK_NOTES: 'bmNotes',        // storage.local: { [bookmarkId]: { u, n, t } } notes on bookmarks (kept by the bookmark, not its address)
  STARS: 'stars',             // storage.local: { [normalizedUrl]: { u, ti, t } } pages the user starred
  FAVICONS: 'favicons',       // storage.local (Firefox only): { [host]: { d, s, t } } each site's icon as a data: URL (d), from s, kept at t
  RATES: 'rates',             // storage.local: { rates: { [code]: per US dollar }, updated, t } the exchange rates last read (utils/lookups.js)
  WEATHER: 'weather',         // storage.local: { place, units, t, forecast } the forecast at the header's weather's place, as last read (utils/lookups.js forecastAt)
  VIEW: 'view',               // storage.local: { sort, collapsed: string[], settingsTab } how the switcher lays tabs out, and Settings' last category
  NUDGE: 'nudge',             // storage.local: { day, runs, shown, last, never } the "use Alt+Q" nudge (never sent anywhere)
  LAST_OPEN: 'lastOpen',      // storage.session: when the switcher last opened
  PREFERENCES: 'prefs',             // storage.local: { lang: 'auto'|one of LANGS (utils/i18n.js), startup: boolean, cardSize: 'default'|'small'|'large'|'list', accent: '#rrggbb', allWindows: boolean, theme: 'dark'|'light'|'system',
                              //   pinnedFirst, showClosed, showSnoozed, showAge, showGroups, groupWrap, ownWindow, searchHistory, searchBookmarks, searchPages, searchArchive, searchClosed, showSiteTags, lite: boolean, titleLines: 1|2, searchLimit: 8|14|24, iconTips: number,
                              //   cardButtons, cardPicture, pictureHeight, cardSpacing, textSize, showHost: one of their CHOICES (store.js), showFavicons, showTags, showNotePreview, showUsedTime, showGroupEdge, dimAsleep: boolean } Settings (store.js getPreferences has the defaults)
  NO_CAPTURE: 'nocap',             // storage.session: normalized URLs Chrome refused to screenshot (the Web Store, some built-in pages)
  RESUME: 'resume',           // storage.session: { t, query, scope, sort, starred, filter, key } reopen the switcher where it was (after a one-tab capture)
  OVERLAY: 'overlay',         // { tabId, t } tab currently covered by the overlay
  LAUNCH: 'launch',           // { token, t, ctx } one-time launch for the next switcher
  GRAB: 'grab',               // storage.session: how many milliseconds Chrome's last screenshot took (utils/capture.js grabAffordable)
  MENUS: 'menus',             // storage.session: { signature, states } the browser's right-click menus as last made (utils/context-menus.js); background only
  STANDBY: 'standby',         // storage.session: { [token]: { tabId, windowId, t } } what lets a prepared frame read and draw the tabs ahead (one per tab)
  PALETTE_RECENT: 'palRecent', // storage.local: string[] ids of the command palette's actions, most recently run first
  PALETTE_QUERIES: 'palQueries', // storage.local: string[] what was typed in the command palette before running something, newest first
  WINDOW_NAMES: 'windowNames', // storage.local: { [windowId]: { name, urls, t, pending? } } the names given to windows (utils/window-names.js)
  GROUP: 'group',             // storage.session: { id, t } the tab group the switcher is inside of (group ids last one browser session)
  CLOSED_HIDDEN: 'closedHidden', // storage.local: { [key]: t } "Recently closed" entries removed from the list (key: normalized URL, 'w:' + it for a window)
  WORKSPACES: 'workspaces',   // storage.local: { list: [{ id, name, color, key, icon, tabs: [{ id, url, title, pinned, used }], sites, groups, pinned }], current, last } named sets of tabs, the one in use and the one before it (utils/workspaces.js)
  WORKSPACE_KEYS: 'workspaceKeys', // storage.local: { digits: number[], previous: boolean, count: number } what the shortcuts on web pages need of the workspaces (hotkey.js reads it as Alt goes down); written with them
  WORKSPACE_TABS: 'workspaceTabs', // storage.session: { [tabId]: { [workspaceId]: memberId | '' } } which open tab is which workspace's tab ('': joined until it closes); written by the background only
  WORKSPACE_WINDOWS: 'workspaceWindows', // storage.session: { [windowId]: workspaceId } the windows opened for a workspace (its tabs open there again); written by the background only
  WORKSPACE_PENDING: 'workspacePending', // storage.session: { members, keep, leaving, empty } what the background has yet to do of the workspaces, kept for its next start (utils/workspaces.js getWorkspacePending); background only
  WORKSPACE_JOINED: 'workspaceJoined', // storage.local: [{ workspace, tab, url, pinned, window? }] the tabs that joined a workspace until they close, by their page's address: they join it again when the browser puts them back as it starts (utils/workspaces.js getWorkspaceJoined); background only
  WORKSPACE_WINDOW_PAGES: 'workspaceWindowPages', // storage.local: [{ workspace, urls, window? }] the windows opened for a workspace, by their tabs' addresses: each is its window again when the browser puts it back as it starts (utils/workspaces.js getWorkspaceWindowPages); background only
  CHOICES: 'choices',         // storage.local: { [typed]: { [result key]: { c, t } } } which result the search's list was chosen in for what was typed (utils/choices.js)
  CHANGED: 'changed',         // storage.session: { [tabId]: when } tabs whose title or icon changed while nobody looked at them, until they are looked at
  UNSEEN: 'unseen',           // storage.session: { [tabId]: when } tabs opened in the background and not looked at yet ("New")
  TIDY_CLOCK: 'tidyClock',    // storage.local: { last, away: [[from, to]] } when the tidying last ran, and the stretches of time away since (not counted as unused)
  TIDIED: 'tidied',           // storage.session: { count, days, t } tabs the last automatic tidying archived (the switcher says so once)
  STORAGE_WARNED: 'storageWarned', // storage.session: the day (utils/review.js dayOf) the switcher last said a storage place is nearly full
  CLOSED_UNDO: 'closedUndo',  // storage.session: { at, tabs: [{ url, windowId, index, pinned, group? }] } tabs closed along with the one the overlay sat on (it closed too, before it could offer Undo): its next open offers it
  MEDIA: 'media',             // storage.session: { [tabId]: { [frameId]: { media, playing, kind, title, artist, canPrevious, canNext, muted, t } } } what each frame plays (media-hook.js)
  MEDIA_SEARCH: 'mediaSearch', // storage.session: { [tabId]: { origin, record } } tabs whose deep search (or recording) is on (utils/media-downloads.js); background only
  DOWNLOAD_SHOW: 'downloadShow', // storage.session: number[] downloads to show in their folder when they finish; background only
  DOWNLOAD_DIRECT: 'downloadDirect', // storage.session: { [downloadId]: { tabId, file, options } } the media downloader's direct downloads, taken again by the download manager page when the server refuses them; background only
  DOWNLOAD_SETTINGS: 'downloadSettings', // storage.local: { folder, conflict, saveAs, connections, speedLimit, retries, showWhenDone, audio, pattern, sort, convert, tags, subtitles, zip } the media downloader's advanced options and order as last used
  DOWNLOADED: 'downloaded',   // storage.local: string[] the media downloader's rows downloaded (their keys), newest last (LIMITS.DOWNLOADED_MAX)
  DOWNLOADS_AT_ONCE: 'downloadsAtOnce', // storage.local: number, how many downloads the download manager page runs at once
  HIGHLIGHTS: 'highlights',   // storage.local: { [normalized url]: { url, title, t, items: [{ id, color, exact, prefix, suffix, start, end, note, t }] } } text highlighted on pages (utils/highlights.js)
  STICKY_NOTES: 'stickyNotes', // storage.local: { [normalized url]: { url, title, t, hidden?, items: [{ id, text, color, x, y, width, height, viewportWidth, anchor, collapsed, sized, z, t, edited }] } } notes stuck on pages (utils/sticky-notes.js)
  DRAWINGS: 'drawings',       // storage.local: { [normalized url]: { url, title, t, count, bytes, rev, hidden? } } the pages that have drawings (utils/drawings.js); each one's under drawingKey(url), its images under drawingImageKey(id)
  PICKED_COLORS: 'pickedColors', // storage.local: string[] the colours last picked with the page tools ('#RRGGBB'), newest first (utils/colors.js RECENT_COLORS_MAX)
  USAGE_DAYS: 'usageDays',    // storage.local: string[] the days whose time on sites is kept ('YYYY-MM-DD', each under usageDayKey); background only writes
  USAGE_SEGMENT: 'usageSegment', // storage.session: { site, tabId, start, last, since } the time on the active site not counted yet, and { previous: { site, endedAt } }
  USAGE_LIMIT_DAY: 'usageLimitDay', // storage.local: { day, more: { [rule]: count }, ignore: [rules] } today's "5 more minutes" and "Ignore the limit today"
  FOCUS: 'focus',             // storage.local: { phase: 'focus'|'break', start, end, round, rounds, focusMinutes, breakMinutes } the focus session running
  NETWORK: 'network',         // storage.local: { columns, widths, sort, preserveLog, openIn, maxRequests, timeFormat, sizeUnits, bodies, detailSize } the network inspector's settings (utils/network-open.js)
  WATCHES: 'watches',         // storage.local: [{ id, url, title, name, selector, label, condition, interval, text, history, values, unseen, ... }] the watched pages (utils/watch-store.js makeWatch)
  WATCH_DRAFT: 'watchDraft',  // storage.session: { url, title, favIconUrl, selector, label, text, preview, id? } a watch to add (or edit) that the switcher's form opens with (launch show 'watch:draft')
  WATCH_PICKING: 'watchPicking', // storage.session: { [tabId]: { draft, t } } the pages the element picker runs in, and the watch it picks for; background only
  DOWNLOAD_RULES: 'downloadRules', // storage.local: { rules: [{ id, enabled, when: 'type'|'site'|'name'|'url', value, folder, rename, conflict }] } where the browser's downloads are saved and how named (utils/download-manager.js)
  DOWNLOAD_SOURCES: 'downloadSources', // storage.local: { [download id]: { job, at } } the media downloader's job each of its saved files came from (download again); download.js writes it
  SNIPPETS: 'snippets',       // storage.local: { list: [{ id, name, abbreviation, body, folder, uses, used, t }], seeded, settings: { expand, trigger, sitesOff } } the text snippets and how they expand (utils/snippets.js)
  SNIPPET_KEYS: 'snippetKeys', // storage.local: { abbreviations: string[], trigger, sitesOff } what snippets.js on web pages needs to expand abbreviations; written with the snippets
  FORM_SETS: 'formSets',      // storage.local: { sets: [{ id, name, origin, path, digit, passwords, fields, created, updated }], options: { fillOnOpen, locale, seed } } the Form filler's saved values and settings (utils/form-sets.js)
  SITE_CODE: 'siteCode',      // storage.local: { rules: [{ id, name, enabled, scope, target, css, js, runAt, world, created, updated, url }] } Site CSS & JS's rules, in the order they are put in pages (utils/site-code.js)
  SITE_CSS: 'siteCss',        // storage.local: [{ id, match, css }] the CSS of the rules that are on, for site-css.js to read as pages load (written by the background with the rules)
  HIDDEN_ELEMENTS: 'hiddenElements', // storage.local: { rules: [{ id, scope ('site' | 'page'), target, selector, label: { tag, text }, enabled, created }] } elements hidden with the page tools that stay hidden after a reload (utils/hidden-elements.js; put in pages with the Site CSS)
  POPUP_POSITIONS: 'popupPositions', // storage.local: { [popup kind]: { x, y, edgeX, edgeY } } where each kind of floating panel was dragged to (utils/draggable.js; not in backups)
  SITE_CODE_ERRORS: 'siteCodeErrors', // storage.session: { [rule id]: { message, line, column, url, at } } the last error each rule's script had (written by the background; the switcher's cards show it)
  REQUEST_RULES: 'requestRules', // storage.local: { paused, rules: [{ id, name, enabled, action, match, filter, types, domains, methods, tabId, redirect, mockType, mockBody, headers, created, updated }] } Request rules, the first winning (utils/request-rules.js)
  REQUEST_RULE_ERRORS: 'requestRuleErrors', // storage.session: { [rule id]: message } what the browser said when a rule couldn’t be registered (background only)
  REQUEST_RULE_HITS: 'requestRuleHits', // storage.session: { [rule id]: { count, last } } how often each rule applied since the browser started (background only)
  THROTTLING: 'throttling', // storage.session: { [tabId]: { preset, latency, download, upload, cache, cpu, since } } the tabs throttled now (utils/throttling.js)
  LINK_PREVIEW_PLACES: 'linkPreviewPlaces', // storage.local: { all: { x, y, width, height }, sites: { [host]: { x, y, width, height, t } } } where the link preview was last moved or resized to (link-preview.js)
  LINK_PREVIEWS: 'linkPreviews', // storage.session: { [tabId]: { token, url, claimed, frameId, ruleIds } } the link previews open (background only: utils/link-preview-tabs.js)
  ENVIRONMENTS: 'environments', // storage.local: [{ id, name, bases: [{ id, label, url }] }] the same site's addresses on each environment (utils/environments.js)
  LIVE_RELOADS: 'liveReloads', // storage.session: { [tabId]: { mode, seconds, scope, since } } the tabs live reload is on in (utils/live-reload-tabs.js)
  RESPONSIVE_VIEWS: 'responsiveViews', // storage.session: { [tabId]: ruleIds } the Responsive views pages open and the rules that let their frames load (utils/responsive-tabs.js)
  RESPONSIVE_DEVICES: 'responsiveDevices', // storage.local: [{ device, rotated, width?, height? }] the screen sizes the Responsive views page shows (utils/responsive-devices.js)
  LAYOUT_GRID: 'layoutGrid', // storage.local: { columns, gutter, width } the layout debugger's grid (page-tools.js)
  PAGE_ERRORS_ON: 'pageErrorsOn', // storage.local: true while Page errors collects what goes wrong on the pages (utils/page-errors.js)
  PAGE_ERRORS: 'pageErrors', // storage.session: { [tabId]: { url, items: [{ kind, message, source, line, column, stack, status, type, count, first, last }] } } (utils/page-errors.js)
  ACCESSIBILITY_TARGET: 'accessibilityTarget', // storage.local: '2.2-AA' the WCAG version and level the Accessibility check holds a page to (utils/wcag.js TARGETS; accessibility.js writes it)
  TURBO_JOBS: 'turboJobs', // storage.local: [{ id, url, filename, referrer, size, etag, lastModified, segments, state, done, speed, ... }] the turbo downloads not yet saved (utils/turbo.js)
  RECORDINGS: 'recordings', // storage.local: [{ id, format, url, title, tracks, start, limits, state, elapsed, bytes, segments, gaps, bitrate, ... }] live stream recordings not yet saved (utils/recordings.js)
  DOWNLOAD_PLAN: 'downloadPlan', // storage.local: { entries: [{ id, url, filename, referrer, turbo, idle, enabled, repeat, at, time, days, nextRun, queued, ... }] } planned, repeating and queued downloads (utils/download-schedule.js)
  DOWNLOAD_RETRIES: 'downloadRetries', // storage.local: { [download id]: { attempts, at, error, waiting } } the interrupted downloads auto-resume is looking after (utils/download-resume.js)
  GALLERY_JOBS: 'galleryJobs', // storage.session: { [id]: { id, tabId, mode, start, title, site, state, reason, pages, found, errors, items: [...], ... } } galleries collected across pages (utils/gallery-crawl.js)
  GALLERY_DRAFT: 'galleryDraft', // storage.session: { tabId, options, t } the gallery form, kept while the Next button is picked in the page
  AUTO_RULES: 'autoRules',     // storage.local: [{ id, name, enabled, paused, host, path, collect, linkPattern, conditions, when, folder, privateWindows, perMinute, created }] (utils/auto-rules.js)
  AUTO_RULES_SEEN: 'autoRulesSeen', // storage.local: { [rule id]: { count, last, urls: { [key]: time } } } what each auto rule downloaded (utils/auto-rules.js: capped, pruned)
  AUTO_RULE_DRAFT: 'autoRuleDraft', // storage.session: a rule to add, made in the media downloader, for the download manager page's editor
  DOWNLOAD_TABS: 'downloadTabs', // storage.session: { [download id or url]: tabId } the tab each of the extension's own downloads was started from (its notes go there)
  UPDATE: 'update',           // storage.local: { etag, latest, checked, error, skipped, snoozedUntil, storeReady, applying } the updater's checks (utils/updater.js cleanUpdateState)
  UPDATE_OPENED: 'updateOpened', // storage.session: true once the switcher opened since the browser started (the update notice shows at that first open only)
  UPDATE_SOURCE: 'updateSource', // storage.local, tests only: a base address on this computer the updater reads instead of GitHub (utils/updater.js updateSources)
});

export const SNOOZE_ALARM = 'tabazing:snooze'; // chrome.alarms name: the next snoozed tab's wake-up time
export const TIDY_ALARM = 'tabazing:tidy'; // chrome.alarms name: every quarter of an hour, tabs not used for long go to sleep or into the archive (Settings)
export const DOWNLOADS_ALARM = 'tabazing:downloads'; // chrome.alarms name: every 6 hours, finished downloads older than Settings say leave the list (never their files)
export const MENUS_ALARM = 'tabazing:menus'; // chrome.alarms name: at 17:00 and at midnight the right-click menu's "This evening" and "Tomorrow evening" change places
export const USAGE_ALARM = 'tabazing:usage'; // chrome.alarms name: every minute the time on the active site is counted (Time on sites)
export const USAGE_LIMIT_ALARM = 'tabazing:usage-limit'; // chrome.alarms name: the active site's daily limit is about to be reached, or is
export const FOCUS_ALARM = 'tabazing:focus'; // chrome.alarms name: the focus session's phase ends (focus -> break -> …)
export const WATCH_ALARM = 'tabazing:watch'; // chrome.alarms name: when the next watched page is due a look
export const TURBO_ALARM = 'tabazing:turbo'; // chrome.alarms name: every minute while turbo downloads are unfinished, those that stopped (the browser restarted, the page that ran them closed) go on
export const DOWNLOAD_RETRY_ALARM = 'tabazing:download-retry'; // chrome.alarms name: the next interrupted download's try to resume
export const DOWNLOAD_PLAN_ALARM = 'tabazing:download-plan'; // chrome.alarms name: the next planned download's start (or the quiet hours' end)
export const UPDATE_ALARM = 'tabazing:update'; // chrome.alarms name: once a day, a look for a newer version (Settings -> Version: Check every day)
export const previewKey = (url) => 'pv:' + url; // storage.local, `url` already normalized
export const sharpKey = (url) => 'pvhd:' + url; // storage.local: the sharp copy of the same capture (big preview)
export const tabMetaKey = (tabId) => 'm:' + tabId; // storage.session: { u, ti, f } last known url/title/icon of an open tab
export const pageTextKey = (tabId) => 'pt:' + tabId; // storage.session: { u, x, t } the text an open tab showed (utils/page-text.js), in memory only
export const foundMediaKey = (tabId) => 'fm:' + tabId; // storage.session: { page, items } the media files a tab's requests were seen to load (utils/media-downloads.js)
export const downloadJobKey = (id) => 'dj:' + id; // storage.session: one download for the download manager page to take (download.js)
// The cards' previews are WebP (a third smaller than JPEG at the same quality, so more of them fit). Those stored
// before 6.18 are JPEG, and still read: PREVIEW_PREFIXES; so are the sharp copies (WebP is too slow to write at
// their size: see storeShot in capture.js).
export const PREVIEW_PREFIX = 'data:image/webp;base64,';
export const PREVIEW_PREFIXES = Object.freeze([PREVIEW_PREFIX, 'data:image/jpeg;base64,']);

export const WINDOW_STATES = Object.freeze(['normal', 'maximized', 'fullscreen']);
export const MODES = Object.freeze(['overlay', 'window']);
export const CLOSE_REASONS = Object.freeze(['cancel', 'switch', 'restore', 'blur']);
// What a launch can ask the switcher to show at once (its `show`): “What’s new”, Settings, the jump letters, the duplicate
// tabs (before they close), a new workspace of the window's tabs to name (the toolbar button's menu), one workspace's
// card in Settings -> Workspaces, open: 'workspace' and its id ('workspace:abc', made by a page's menu), and the media
// downloader: 'downloads', on a kind ('downloads:video'), on Download gallery… ('downloads:gallery') or looking up a link ('downloads:link:https://…'); the page tools'
// QR code dialog, of the page ('qr') or of a text ('qr:https://…', a link or a selected text, up to LAUNCH_LINK_MAX), and
// their colour dialog ('color', on a colour just picked: 'color:ff8800'); Time on sites ('usage'); the watched
// pages: 'watch', or the form of a watch to add ('watch:draft', KEY.WATCH_DRAFT); the snippets,
// on one of them ('snippets:abc', just saved from a page's menu) or not; the page tools' Live reload, Switch environment,
// Site data, Page errors, Broken links and URL parameters dialogs ('live-reload', 'environments', 'site-data', 'page-errors',
// 'broken-links', 'url-parameters'). The updater: 'whats-new:updated' (just updated: "Updated to vX" over the notes), and
// 'update' (Settings -> Version) or 'update:run' (its progress dialog, in the switcher's own window, where a folder can be chosen).
export const LAUNCH_SHOWS = Object.freeze(['whats-new', 'settings', 'jump', 'duplicates', 'save-window', 'workspace', 'downloads', 'highlights', 'qr', 'color', 'usage', 'watch', 'snippets', 'live-reload', 'environments', 'site-data', 'page-errors', 'broken-links', 'url-parameters', 'update']);
/** The longest link a launch may ask the downloader to look up (and the longest text the QR code dialog opens on). */
export const LAUNCH_LINK_MAX = 4096;
const LAUNCH_DOWNLOADS = /^(?:video|audio|image|subtitle|gallery|link:https?:\/\/\S+)$/i;
/** A launch's `show` as { kind, detail } (one of LAUNCH_SHOWS; 'workspace' only with a workspace's id after it; 'downloads' with nothing, a kind or a link; 'qr' with nothing or a text; 'color' with nothing or a colour), else null. */
export function launchShow(show) {
  if (typeof show !== 'string') return null;
  const at = show.indexOf(':'), kind = at < 0 ? show : show.slice(0, at), detail = at < 0 ? '' : show.slice(at + 1);
  if (!LAUNCH_SHOWS.includes(kind)) return null;
  const valid = kind === 'workspace' ? /^[a-z0-9]{1,24}$/.test(detail) // (a workspace's id: utils/workspaces.js)
    : kind === 'downloads' ? at < 0 || (LAUNCH_DOWNLOADS.test(detail) && detail.length <= LAUNCH_LINK_MAX + 5)
    : kind === 'qr' ? detail.length <= LAUNCH_LINK_MAX
    : kind === 'watch' ? at < 0 || detail === 'draft'
    : kind === 'snippets' ? at < 0 || /^[a-z0-9]{1,24}$/.test(detail) // (a snippet's id: utils/snippets.js)
    : kind === 'color' ? at < 0 || /^[0-9a-f]{6}$/i.test(detail)
    : kind === 'whats-new' ? at < 0 || detail === 'updated'
    : kind === 'update' ? at < 0 || detail === 'run'
    : at < 0;
  return valid ? { kind, detail } : null;
}

export const LIMITS = Object.freeze({
  THUMB_MAX: 560,               // px, longest side of a stored thumbnail (the cards)
  SHARP_MAX: 1920,              // px, longest side of the sharp copy of the same capture (the big preview)
  MAX_SHARP: 80,                // most sharp copies kept (the oldest, and those of closed tabs, go first)
  MAX_SHARP_BYTES: 40 * 1024 * 1024, // ...and in total (the unlimitedStorage permission lifts the 10 MB quota)
  MAX_PREVIEWS: 300,            // most previews kept on disk (storage.local)
  MAX_PREVIEW_BYTES: 6 * 1024 * 1024, // ...and in total, well under storage.local's 10 MB quota
  PREVIEW_TIME_TO_LIVE_MILLISECONDS: 7 * 24 * 60 * 60 * 1000, // a preview no open tab uses is deleted 7 days after it was last captured or used
  CLEANUP_EVERY_MILLISECONDS: 6 * 60 * 60 * 1000,    // preview cleanup runs at most this often (from the save path, no alarms permission)
  CLEANUP_BOOT_DELAY_MILLISECONDS: 60 * 1000,        // ...and not in the first minute after browser start, while Chrome is still restoring tabs
  MAX_SLEPT: 2000,              // most discarded-tab ids remembered
  MAX_URL_KEY: 2048,            // longer URLs are not used as preview keys
  CLOSED_LOG_TIME_TO_LIVE_MILLISECONDS: 7 * 24 * 60 * 60 * 1000, // our own closed-tab log keeps 7 days
  MAX_CLOSED_LOG: 200,          // ...and at most this many entries
  CLOSED_PREVIEW_LOOKUP: 60,    // previews are looked up for the newest this-many closed entries
  MAX_MRU: 500,
  MAX_FAVICONS: 1000,                     // site icons kept (Firefox): the most recently seen sites
  FAVICON_MAX_LENGTH: 24 * 1024,          // ...each a data: URL this long at most (a 32 px PNG is 1-3 KB)
  CAPTURE_GAP_MILLISECONDS: 520,          // Chrome allows ~2 captureVisibleTab calls per second
  PREVIEW_FRESH_MILLISECONDS: 1500,       // a page's screenshot this recent isn't taken again when Windowful tabs opens over it
  SHOT_BUDGET_MILLISECONDS: 120,          // opening takes the page's screenshot first only while Chrome's last one took at most this long (on a busy computer: none, it opens at once)
  SHOT_WAIT_MILLISECONDS: 200,            // ...and the switcher shows itself this long after the screenshot was started at the latest (one that comes later is thrown away: it could picture the switcher)
  GRAB_STALE_MILLISECONDS: 1000,          // a screenshot under way this long is given up on (opening takes a new one); one taken is saved this long after, unless a switcher opened over it first
  LAUNCH_TIME_TO_LIVE_MILLISECONDS: 15000,         // how long a launch token stays valid
  STANDBY_TIME_TO_LIVE_MILLISECONDS: 30 * 60 * 1000, // ...and a standby token (renewed each time its tab is prepared again)
  OPENING_LOCK_MILLISECONDS: 1500,        // presses during this window are queued, not re-opened
  STANDBY_DROP_MILLISECONDS: 60 * 1000,   // a prepared (invisible) switcher frame is dropped after its tab has been hidden this long
  OVERLAY_WATCHDOG_MILLISECONDS: 2500,
  PAGE_FROZEN_MILLISECONDS: 800,   // the page hasn't even run the overlay's code by then: it is frozen (busy): the popup window instead (before the watchdog's first look)
  OVERLAY_VISIBLE_MILLISECONDS: 1200,     // shown this long and Chrome has never reported it visible: a blocked click or key opens the popup window instead    // no READY by then -> overlay failed, use the popup window
  POINTER_VISIBLE_MILLISECONDS: 300,      // overlay must be fully visible this long before clicks count
  KEYS_GRACE_MILLISECONDS: 800,           // keys work right away (quick Alt+Q flick) until visibility is known
  RECENTLY_CLOSED: 8,           // most "Recently closed" entries shown
  RECENTLY_CLOSED_SEARCH: 24,   // ...or this many while searching (search reaches the whole 7-day log)
  RECENTLY_CLOSED_WINDOWS: 2,   // of which at most this many whole windows
  RECENTLY_CLOSED_MAX_AGE_SECONDS: 4 * 3600, // only things closed in the last 4 hours
  NOTE_MAX: 1000,               // characters in one tab note
  MAX_NOTES: 500,
  TITLE_MAX: 200,               // characters in a name given to a tab
  MAX_TITLES: 1000,             // most names given to tabs kept (the oldest go first)
  WOKEN_TIME_TO_LIVE_MILLISECONDS: 24 * 3600 * 1000, // a woken tab stops being "back from snooze" after this long, looked at or not
  MAX_SNOOZED: 300,             // most snoozed tabs kept               // most tab notes kept (the oldest go first)
  MAX_STARS: 300,               // most starred pages kept (their previews are kept like an open tab's)
  MAX_COLLAPSED: 200,           // most collapsed sections remembered
  MAX_CLOSED_HIDDEN: 300,       // most "Recently closed" entries remembered as removed from the list
  CLOSED_HIDDEN_TIME_TO_LIVE_MILLISECONDS: 30 * 24 * 3600 * 1000, // ...each for this long (Chrome's own list can reach further back than our 7-day log)
  RESUME_TIME_TO_LIVE_MILLISECONDS: 15000,         // a resume note older than this is ignored
  CLOSED_UNDO_MILLISECONDS: 60000,                 // tabs closed with the switcher's own (KEY.CLOSED_UNDO): its next open offers Undo this long after
  SWEEP_MAX_TABS: 100,          // most tabs one "Capture all previews" run visits
  SWEEP_STALE_MILLISECONDS: 6 * 60 * 60 * 1000, // tabs whose preview is newer than this are skipped
  SWEEP_PAINT_MILLISECONDS: 300,         // wait after a tab finishes loading, so the screenshot isn't blank
  SWEEP_LOAD_MILLISECONDS: 2500,         // ...and give up waiting for a slow page after this long
  FLYOUT_WINDOW_MILLISECONDS: 30 * 60 * 1000, // the first-run flyout is offered for this long after install
  FLYOUT_SHOW_MILLISECONDS: 20000,        // ...and stays on a page this long unless dismissed
  STARTUP_OPEN_MILLISECONDS: 3500,        // "Open Windowful tabs when Chrome starts" waits this long for Chrome to restore the tabs
  MEDIA_STATE_MAX: 4096,        // characters in one page's media report (it is JSON text from an untrusted page)
  MEDIA_TEXT_MAX: 300,          // ...and in its title or artist
  MEDIA_FRAMES_MAX: 8,          // frames remembered per tab (the most recent reports)
  PALETTE_RECENT: 6,           // recently run palette actions remembered (shown when nothing is typed)
  PALETTE_QUERIES: 20,         // ...searches typed in it remembered (Alt+↑ / Alt+↓)
  PALETTE_QUERY_LENGTH: 200,   // ...characters of one
  PALETTE_PINNED: 20,          // actions pinned to its top
  PALETTE_KEYS: 30,            // shortcuts given to its actions
  MEDIA_PAUSED_MILLISECONDS: 60 * 60 * 1000, // media paused this long leaves the player's list (as in Chrome's own media controls)
  PAGE_TEXT_MAX: 15000,         // characters of a page's text kept for searching inside pages (its start: what it shows first)
  PAGE_TEXT_TOTAL_BYTES: 6000000, // ...and of all pages together, in bytes, well inside storage.session's 10 MB (the pages read longest ago go first)
  PAGE_TEXT_RESULTS: 40,        // most tabs one search inside pages answers with
  CHANGED_SETTLE_MILLISECONDS: 8000, // a tab's title or icon changing this soon after its page loaded is the page settling, not news
  MAX_CHANGED: 500,             // most tabs marked as changed in the background
  MAX_UNSEEN: 500,              // most tabs marked as not visited yet
  BROWSER_START_MILLISECONDS: 20000, // tabs that open this soon after the browser started are the ones it puts back (not new, nor copies to close)
  REOPENED_MILLISECONDS: 10 * 60 * 1000, // a tab of a page a tab closed on this long ago at most is that tab back (Undo, a window reopened): not new
  TIDY_EVERY_MINUTES: 15,       // how often the automatic tidying looks (Settings -> Put tabs to sleep / Archive tabs)
  DUPLICATE_NEW_TAB_MILLISECONDS: 10000, // a tab this new whose first page is open already is the duplicate (Settings -> Switch to the open tab)
  SEARCH_FILTERED: 60,          // most results the search's list shows for one kind (its filter: In pages, Bookmarks...)
  FOUND_MEDIA_MAX: 600,         // media files remembered per tab from its requests and the sites' APIs (pictures go first)
  FOUND_IMAGE_MIN_BYTES: 8192,  // ...pictures smaller than this aren't (icons, tracking pixels)
  MEDIA_SCAN_MILLISECONDS: 4000, // a page's scan for media is given up after this long
  MEDIA_PROBE_MILLISECONDS: 6000, // ...and asking a server a file's size
  SITE_WAIT_MILLISECONDS: 6000, // the list waits this long for the sites' APIs (what comes later is added as it comes)
  SITE_FETCH_MILLISECONDS: 15000, // one request to a site's API is given up after this long
  DOWNLOADED_MAX: 3000,         // rows remembered as downloaded
  MEDIA_PROBE_MAX: 40,          // files asked about at once
  MEDIA_DOWNLOAD_MAX: 500,      // files one download takes
  MEDIA_REPORT_MAX: 300000,     // characters in one deep search report (JSON text from an untrusted page)
  HIGHLIGHT_PAGES_MAX: 2000,    // pages with highlights kept (the ones changed longest ago go first)
  HIGHLIGHTS_PER_PAGE_MAX: 500, // highlights on one page
  HIGHLIGHT_TEXT_MAX: 5000,     // characters of one highlight's text kept
  HIGHLIGHT_CONTEXT: 32,        // characters before and after it kept to find it again (its prefix and suffix)
  HIGHLIGHT_NOTE_MAX: 1000,     // characters of one highlight's note
  HIGHLIGHT_WATCH_MILLISECONDS: 10000, // a page's highlights not found yet are looked for again in what it adds this long after it loads
  STICKY_PAGES_MAX: 2000,       // pages with sticky notes kept (the ones changed longest ago go first)
  STICKY_NOTES_PER_PAGE_MAX: 50, // sticky notes on one page
  STICKY_TEXT_MAX: 10000,       // characters of one sticky note
  DRAWING_PAGES_MAX: 1000,      // pages with drawings kept (the ones changed longest ago go first)
  DRAWING_ITEMS_PER_PAGE_MAX: 500, // objects drawn on one page
  DRAWING_POINTS_MAX: 5000,     // points of one stroke
  DRAWING_TEXT_MAX: 5000,       // characters of one text
  DRAWING_IMAGE_MAX: 3_000_000, // characters of one image (its data: URL, about 2.2 MB)
  DRAWING_PAGE_MAX: 8_000_000,  // characters of one page's drawings and images together
  DRAWING_PICTURE_READ_MAX: 60_000_000, // characters of a picture (its data: URL) a page may give to be made smaller (a message holds at most 64 MB)
  FORM_SETS_MAX: 500,           // the Form filler's saved sets, on all sites together
  FORM_SET_FIELDS_MAX: 200,     // fields one set keeps
  FORM_SET_VALUE_MAX: 5000,     // characters of one field's value
  FORM_SET_NAME_MAX: 80,        // characters of a set's name
  SITE_CODE_RULES_MAX: 500,     // Site CSS & JS's rules, on all sites together
  SITE_CODE_TEXT_MAX: 200_000,  // characters of one rule's CSS, and of its JS
  SITE_CODE_NAME_MAX: 80,       // characters of a rule's name
  SITE_CODE_TARGET_MAX: 2000,   // characters of where a rule applies (an address, a match pattern, a regular expression)
  HIDDEN_ELEMENTS_MAX: 2000,    // elements kept hidden after a reload, on all sites together
  HIDDEN_SELECTOR_MAX: 1000,    // characters of one hidden element's selector
  HIDDEN_LABEL_MAX: 80,         // characters of the text kept to tell a hidden element by
  REQUEST_RULES_MAX: 500,       // Request rules, everywhere and in tabs together (well under the browsers' limits on rules and regular expressions)
  REQUEST_RULE_NAME_MAX: 80,    // characters of a rule's name
  REQUEST_RULE_FILTER_MAX: 2000, // characters of a rule's URL filter or regular expression, and of where it redirects to
  REQUEST_RULE_DOMAINS_MAX: 50, // initiator domains of one rule
  REQUEST_RULE_HEADERS_MAX: 20, // headers one rule changes
  REQUEST_RULE_HEADER_VALUE_MAX: 4000, // characters of one header's value
  REQUEST_RULE_MOCK_MAX: 100_000, // characters of a mock response's body
});

// The "use Alt+Q" nudge: Chrome never tells extensions about Ctrl+Tab, so a run of quick
// next/previous-tab switches is what it looks for. Counted on this device only.
export const NUDGE = Object.freeze({
  STEP_MILLISECONDS: 1500,                // a step is a switch to the tab right next to the last one, this soon after it
  RUN_STEPS: 3,                 // ...and this many steps in a row make a "run"
  SETTLE_MILLISECONDS: 900,               // the note waits until the switching has stopped this long
  QUIET_AFTER_EVENT_MILLISECONDS: 400,    // switches right after a tab was opened or closed don't count (Chrome picks the neighbour)
  RUNS_BEFORE: 2,               // shown on the second run of a day, not the first
  GAP_MILLISECONDS: 24 * 3600 * 1000,     // at most once a day
  MAX: 3,                       // and three times ever
  AFTER_USE_MILLISECONDS: 10 * 60 * 1000, // never within 10 minutes of opening Windowful tabs
  HABIT_OPENS: 30,              // after this many opens the habit is there: stop for good
  SHOW_MILLISECONDS: 12000,
});

// "How is Windowful tabs working for you?" timing. Counted on this device only (storage.local), same rules for everyone.
export const REVIEW = Object.freeze({
  ASK_AFTER_OPENS: 15,          // not before this many switcher opens...
  ASK_AFTER_MILLISECONDS: 3 * 24 * 3600 * 1000,  // ...and this long after install
  ASK_GAP_MILLISECONDS: 14 * 24 * 3600 * 1000,   // at most one ask per this long
  ASK_MAX: 0,                   // never: Windowful tabs is not on the Chrome Web Store
});

// Where to review Windowful tabs: its Chrome Web Store page, or its Firefox Add-ons page.
export const REVIEW_URL = IS_FIREFOX ? 'https://addons.mozilla.org/firefox/addon/tabazing/reviews/'
  : 'https://chromewebstore.google.com/detail/edjglhlabdmgacehahfdjjffapbkaekk/reviews?utm_source=extension';
// The website (tabatha-vert.vercel.app). Links only: the extension never sends anything there itself.
export const SITE_URL = 'https://tabatha-vert.vercel.app';
export const REPO_URL = 'https://github.com/maxiikk/tabazing'; // the source (the header's GitHub button)
export const CHANGELOG_URL = REPO_URL + '/blob/master/CHANGELOG.md'; // every version's changes ("What’s new": All changes)
/** The version running (manifest.json). */
export const VERSION = chrome.runtime.getManifest().version;
// Pages on the site that Windowful tabs opens. Only where the click came from, the version and the
// language go in the URL; whatever people write is typed on the page itself, never put in a link.
// The language is the one Windowful tabs is shown in (its own setting, see utils/i18n.js), read at the moment of the click.
export const siteUrl = (path, from, extra = '') => `${SITE_URL}${path}?from=${from}&v=${VERSION}&lang=${uiLang()}${extra}`;

export const SWITCHER_PAGE = 'markup/switcher.html';
export const SWEEP_PAGE = 'markup/sweep.html';
export const DOWNLOAD_PAGE = 'markup/download.html';
export const LIMIT_PAGE = 'markup/limit.html'; // "Time’s up": a site's daily limit reached, or blocked while focusing
export const NETWORK_PAGE = 'markup/network.html';
export const OFFSCREEN_PAGE = 'markup/offscreen.html'; // Chrome only: where the background reads watched pages' HTML and plays the download chime (utils/offscreen.js)
export const PEEK_PAGE = 'markup/peek.html';
export const RESPONSIVE_PAGE = 'markup/responsive.html'; // Responsive views: a page shown at several screen sizes side by side (responsive.js)
export const SITE_CODE_PAGE = 'markup/site-code-manager.html'; // Site CSS & JS: every rule, and the permission scripts need (site-code-manager.js)
export const REQUEST_RULES_PAGE = 'markup/request-rules.html'; // Request rules: block, redirect, mock, change headers; throttle a tab (request-rules.js)
export const STUDIO_PAGE = 'markup/studio.html'; // The Media studio: one video or sound file trimmed, cropped, compressed, … (studio.js)
export const IMAGES_PAGE = 'markup/images.html'; // The Media studio’s batch image tools: many pictures converted, resized, renamed at once (images.js)
export const PHOTO_EDITOR_PAGE = 'markup/photo-editor.html'; // The photo editor: one picture in layers, adjusted, painted on, exported (photo-editor.js)
export const RESPONSIVE_PORT = 'tabazing-responsive'; // the Responsive views page's port to the background (its frames may load while it is open)
