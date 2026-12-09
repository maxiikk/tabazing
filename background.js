// Windowful tabs background service worker (ES module).
// Responsibilities:
//   1. Track tab usage order (MRU) and screenshots  -> utils/store.js, utils/capture.js
//   2. Open the switcher when the shortcut is pressed -> openSwitcher()
//   3. Put focus back where it belongs when the switcher closes
//   4. Follow the workspaces' open tabs, open and close them  -> utils/workspace-tabs.js
//   5. The browser's own right-click menus (a page, a link, the toolbar button)  -> utils/context-menus.js
//
// Trust: messages can come from the content script on any page (untrusted
// page context, possibly a compromised renderer) or from our own switcher
// page. Every message is checked for sender and shape; content scripts can
// only ask "open the switcher", say that Alt went down (the screenshot of their own tab is taken, see grabOnAlt)
// say what their own frame plays and what their own page's text is (searching inside pages), and ask for what a shortcut
// on web pages does to their own tab (MESSAGE.PAGE_KEY), nothing else.
//
// Everything here must be safe to run more than once: the worker can be
// suspended and restarted at any moment, and install/reload re-runs setup.

import { MESSAGE, KEY, FRAME_MESSAGE, LIMITS, NUDGE, SWITCHER_PAGE, SWEEP_PAGE, DOWNLOAD_PAGE, SITE_CODE_PAGE, REQUEST_RULES_PAGE, NETWORK_PAGE, LIMIT_PAGE, PHOTO_EDITOR_PAGE, RESPONSIVE_PORT, WINDOW_STATES, CLOSE_REASONS, SNOOZE_ALARM, TIDY_ALARM, MENUS_ALARM, USAGE_ALARM, USAGE_LIMIT_ALARM, FOCUS_ALARM, TURBO_ALARM, DOWNLOAD_RETRY_ALARM, DOWNLOAD_PLAN_ALARM, OFFSCREEN_PAGE, VERSION, LAUNCH_LINK_MAX, pageTextKey } from './utils/constants.js';
import {
  touchMru, removeFromMru, replaceInMru, seedMru, previewFresh, cleanupPreviews, markBoot,
  markDiscarded, moveDiscarded, ensureBoot,
  rememberTab, rememberTabs, forgetTabMeta, logClosedTab, flushClosedTabs, cleanupClosedLog,
  setOverlayTab, clearOverlayTab, isOverlayTab, createLaunch, createStandby, getOnboard, updateOnboard,
  getNudge, updateNudge, getReview, getPreferences,
  takeDueSnoozed, putBackSnoozed, addSnoozed, removeSnoozed, markWoken, forgetWoken, parseMedia, setMedia, forgetMedia, replaceMedia, getMedia,
  markChanged, forgetChanged, getStars, getNotes, toggleStar, setStar, getMru,
  markUnseen, forgetUnseen, moveUnseen, getClosedLog, setNote, updatePreferences, TRANSLATE_LANGUAGES, CONVERT_CURRENCIES,
} from './utils/store.js';
import { dayOf } from './utils/review.js';
import { loadLang, isRtl, uiLang } from './utils/i18n.js';
import { translate, addDictionaries } from './utils/translations.js';
import BACKGROUND_MESSAGES from './utils/background-messages.js';
import { runSweep, cancelSweep, isSweeping, sweepJobs } from './utils/sweep.js';
import { scheduleCapture, cancelCapture, grabForOpen, grabAffordable, storeShot } from './utils/capture.js';
import { isOwnUrl, normalizeUrl, isWorthReopening } from './utils/extension.js';
import { addArchived, removeArchived } from './utils/archive.js';
import { siteInfo, siteScope } from './utils/sites.js';
import { WORKSPACE_LIMITS, getWorkspaces, updateWorkspaces, workspaceId, freeKey, memberOf, ownsTab, getWorkspaceTabs, isMemberUrl, writeWorkspaceKeys } from './utils/workspaces.js';
import {
  workspaceAction, workspaceSwitcherClosed, workspacesChanged, workspaceTabCreated, workspaceTabUpdated, workspaceTabActivated,
  workspaceTabRemoved, workspaceTabReplaced, workspaceWindowRemoved, workspaceWindowCreated, workspaceWindowTabsChanged, rebindWorkspaceTabs,
  workspaceWriteTabs, knownWorkspaces, useWorkspace,
} from './utils/workspace-tabs.js';
import { noteChoice } from './utils/choices.js';
import { detectCodes } from './utils/qr-scan.js';
import { addRecentColor } from './utils/colors.js';
import { pageColors } from './utils/page-colors.js';
import { overlayHost, removeOverlay } from './utils/overlay-host.js';
import { IS_FIREFOX, EXTENSION_ORIGIN, THROTTLING_AVAILABLE, opensOutsidePrivate } from './utils/browser.js';
import { isQuotaError } from './utils/storage-usage.js';
import { shrinkPicture, dataUrlOfBlob } from './utils/image-convert.js';
import { blobOfDataUrl, formatBytes } from './utils/media-files.js';
import { keepFavicon } from './utils/favicons.js';
import { BRIDGED_CALLS, BRIDGED_EVENTS, BRIDGE_PORT } from './utils/api-bridge.js';
import { pageMediaAction } from './utils/media.js';
import { pictureInPicture, pagePictureInPicture, PICTURE_IN_PICTURE_DONE } from './utils/picture-in-picture.js';
import { exchangeRates, weatherNow, searchPlaces, forecastAt } from './utils/lookups.js';
import { cleanPlace } from './utils/weather.js';
import { GROUP_COLORS, groupOf, putInGroup } from './utils/groups.js';
import { cleanPageText, findInPages } from './utils/page-text.js';
import { isVersion } from './utils/releases.js';
import { getWindowNames, cleanWindowNames, windowNamesOf, windowUrls, updateWindowUrls, windowNameClosed, markWindowNamesPending, rematchWindowNames } from './utils/window-names.js';
import { whenLabel, nextSnoozeChange } from './utils/snooze.js';
import { menuItems, menuStates, menuChoice, menuSnoozeAt, pageMember, applyMenus, menusKnown, forgetMenuStates, forgetMenus, MENU_MEDIA, MENU_PAGE_TOOLS } from './utils/context-menus.js';
import { openNetworkInspector, isInspectableUrl } from './utils/network-open.js';
import { noteMediaResponse, mediaPageChanged, forgetTabMedia, mediaTabLoading, noteFoundReport, notePageMedia, downloadChanged, mediaFilesAction, downloadPageAction, downloadFromPage, downloadElement, openDownloadPage, useReferer, fetchPictureBytes } from './utils/media-downloads.js';
import { sendToEditor, takePicture, dataUrlPicture } from './utils/photo-editor/handoff.js';
import { selectionInsights } from './utils/selection-insights.js';
import { HIGHLIGHT_COLORS, HIGHLIGHT_PAGE_CSS, customHighlightCss, highlightAnchoring, highlightKey, getHighlights, addHighlight, editHighlight, removeHighlights, restoreHighlights } from './utils/highlights.js';
import { STICKY_COLORS, stickyPlacement, stickyKey, getStickyNotes, addStickyNote, editStickyNote, removeStickyNotes, restoreStickyNotes, setStickyHidden } from './utils/sticky-notes.js';
import { pageAnchors } from './utils/page-anchors.js';
import { drawingGeometry } from './utils/drawing-geometry.js';
import { drawingPageKey, getDrawingIndex, getDrawing, saveDrawing, setDrawingHidden } from './utils/drawings.js';
import { isFormSetId, formOrigin, setsForUrl, getFormSets, addFormSet, editFormSet, duplicateFormSet, removeFormSet, restoreFormSet, setFormOptions } from './utils/form-sets.js';
import {
  dayOf as usageDayOf, usageDayKey, siteOf, matchingRule, ruleMatches, splitByHour, addTime, addVisit, addFocus, daysToRemove, segmentSpan, isNewVisit,
  limitDayOf, limitStatus, ruleTime, isFocusing, nextPhase, minutesLeft, MINUTE_MILLISECONDS, WARNING_MILLISECONDS,
} from './utils/usage.js';
import { WATCH_ALARM } from './utils/constants.js';
import { PAGE_TOOL_IDS } from './utils/page-tool-keys.js';
import { watchPicker } from './utils/watch-picker.js';
import { galleryAction, onGalleryFinished } from './utils/gallery-crawl.js';
import { watchAutoRules, syncAutoRules, autoRulesAction, autoRulesFromPage, autoRulesChanged, autoRulesTabRemoved } from './utils/auto-rules-runner.js';
import { getWatches, markWatchesSeen, unseenCount, watchName } from './utils/watch-store.js';
import { normalizeText, changeSummary, samePage as samePageWatched } from './utils/page-watch.js';
import { readWatched, readTab, checkWatches, checkDueWatches, scheduleWatches } from './utils/watch-checks.js';
import { watchDownloads, activeDownloads, downloadWatchChanged, downloadPreferencesChanged, downloadsAction, chime } from './utils/download-watch.js';
import { downloadNamed } from './utils/download-names.js';
import { downloadName } from './utils/download-manager.js';
import { watchTurbo, turboReport, turboDownloadChanged, turboWatch, turboAction, turboPreferencesChanged, turboRunning } from './utils/turbo.js';
import { watchRecordings, recordReport, recordDownloadChanged, recordWatch, recordAction } from './utils/recordings.js';
import { watchResume, resumeChanged, resumeDue, resumeOnStartup } from './utils/download-resume.js';
import { watchPlan, planTick, planAction, readPlan } from './utils/download-planner.js';
import { watchCenter, startDownload, downloadCenterAction } from './utils/download-center.js';
import { wantsToast, groupToastEvents, TOAST_BURST_MILLISECONDS } from './utils/download-notify.js';
import { isSnippetId, getSnippets, updateSnippets, syncSnippetKeys, recordSnippetUse, topSnippets, expandSnippet, isSiteOff, newSnippetId, SNIPPET_LIMITS } from './utils/snippets.js';
import { DEFAULT_ACCENT, isAccent, isLightAccent } from './utils/accent.js';
import { PEEK_PORT, linkPreviewMessage, linkPreviewPort, linkPreviewTabRemoved, clearLinkPreviews, showInTab } from './utils/link-preview-tabs.js';
import { startLiveReload, stopLiveReload, readLiveReloads, liveReloadTabUpdated, liveReloadTabRemoved } from './utils/live-reload-tabs.js';
import { openResponsiveViews, isResponsiveUrl, responsivePort, responsiveTabRemoved, clearResponsiveViews } from './utils/responsive-tabs.js';
import { siteDataAction } from './utils/site-data.js';
import { pageErrorsAction, notePageErrors, notePageResponse, notePageRequestError, pageErrorsTabRemoved, syncPageErrorScripts } from './utils/page-errors.js';
import { linkCheckAction } from './utils/link-check.js';
import { getSiteCode, rulesForUrl, saveRule, setRuleEnabled, removeRule, restoreRule, duplicateRule, cleanRule, isRuleId, canHaveRules, ruleMatches as siteCodeRuleMatches, openableUrl, withoutHash } from './utils/site-code.js';
import { syncSiteCode, siteCodeStatus, siteCodeErrors, clearSiteCodeError, noteSiteCodeError, runSiteCodeNow, DRAFT_RULE_ID } from './utils/site-code-scripts.js';
import { getHiddenElements, hiddenRulesForUrl, hiddenRulesForSite, saveHidden, removeHidden, removeHiddenForSite, setHiddenEnabled, editHiddenSelector } from './utils/hidden-elements.js';
import { getEnvironments, matchEnvironment, addressAt, environmentKind } from './utils/environments.js';
import { forgetTabRules, cleanRule as cleanRequestRule } from './utils/request-rules.js';
import { syncRequestRules, requestRuleErrors, checkRequestRule, requestRuleHits, clearRequestRuleHits, countRequest, listenForMocksAtStart } from './utils/request-rules-sync.js';
import { throttleTab, unthrottleTab, forgetThrottled, throttledTabs, canThrottle } from './utils/throttling.js';
import { UPDATE_ALARM } from './utils/constants.js';
import { updateAction, checkForUpdate, noteStoreUpdate, afterUpdate, scheduleDailyCheck, badgeVersion } from './utils/update-check.js';
// The texts this worker shows, in every language (it can't read the dictionaries: Chrome can't start a service worker
// again after it was idle if it imports JSON).
addDictionaries(BACKGROUND_MESSAGES);

// With use_dynamic_url this is a per-session random origin, so pages can't
// probe for the extension's permanent id.
const SWITCHER_URL = chrome.runtime.getURL(SWITCHER_PAGE);
// The origin extension frames actually run in (Chrome: the real id; Firefox: its moz-extension uuid). Used as the
// postMessage target so the launch token can only ever reach our own frame.
const EXTENSION_REAL_ORIGIN = EXTENSION_ORIGIN;
const INJECTABLE = /^(https?|file):/;
// Windowful tabs' own pages (the switcher's window, the sweep window) aren't tabs the user works in.
const ownPage = (url) => isOwnUrl(url);

// First worker start of a browser session: remember when it began (see maybeCleanup in store.js).
ensureBoot().catch(() => {});
// Windowful tabs is a local, unlisted copy: no uninstall page is opened on removal.

// What opening the switcher needs, kept in memory and read again whenever it changes: it asks the browser for nothing
// this worker already knows (every question is a round trip, and on a busy computer each one is a wait). The
// settings, and the tabs' order of use (handed to the switcher with its launch).
let preferencesKnown = null;
const readPreferences = () => getPreferences().then((preferences) => (preferencesKnown = preferences), () => ({}));
const currentPreferences = () => preferencesKnown || readPreferences(); // (what the workspaces' tabs follow: utils/workspace-tabs.js)
let mruKnown = null;
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[KEY.PREFERENCES]) {
    preferencesKnown = null;
    readPreferences();
    if (changes[KEY.PREFERENCES].newValue && changes[KEY.PREFERENCES].newValue.searchPages === false) forgetPageTexts(); // (turned off: none is kept)
    syncTidyAlarm(changes[KEY.PREFERENCES].newValue || {});
    updateActionTitle(); // (its language)
    downloadPreferencesChanged().catch(() => {}); // (the toolbar icon while downloads run, the browser's bubble...)
    turboPreferencesChanged().catch(() => {}); // (the turbo downloads' speed limit)
    planTick().catch(() => {}); // (the queue's size, the quiet hours)
    Promise.resolve(currentPreferences()).then((preferences) => { scheduleDailyCheck(preferences).catch(() => {}); refreshUpdateWaiting(); }).catch(() => {});
  }
  if (area === 'local' && changes[KEY.UPDATE]) refreshUpdateWaiting();
  if (area === 'local' && changes[KEY.WORKSPACES]) { workspacesChanged(); updateActionTitle(); updateBadgeColor(); }
  if (area === 'session' && changes[KEY.MRU]) mruKnown = Array.isArray(changes[KEY.MRU].newValue) ? changes[KEY.MRU].newValue : null;
});
readPreferences();
chrome.storage.session.get(KEY.MRU).then((stored) => { if (!mruKnown && Array.isArray(stored[KEY.MRU])) mruKnown = stored[KEY.MRU]; }).catch(() => {});

// ---------------------------------------------------------- tab count on the toolbar icon
// While a focus session runs (Time on sites) it shows the minutes left of its phase instead, in the phase's colour.
// Else, while watched pages have changes not seen yet, it counts those, in amber (watchUnseen, see the watched pages below).
let watchUnseen = 0;
// Downloads running come before those: how many (Settings -> Downloads: "Count downloads on the toolbar icon"): "↓3".
const downloadsOnBadge = async () => activeDownloads().count > 0 && (await currentPreferences()).downloadBadge !== false;
// A newer version waiting (utils/update-check.js badgeVersion): its number, else ''. The badge's dot and the tooltip say so.
let updateWaiting = '';
let badgeTimer = null;
function updateBadge() {
  clearTimeout(badgeTimer);
  badgeTimer = setTimeout(async () => {
    try {
      const focus = await readFocus();
      if (focus) return await chrome.action.setBadgeText({ text: String(minutesLeft(focus)) });
      if (await downloadsOnBadge()) {
        const { count } = activeDownloads();
        await chrome.action.setBadgeText({ text: '↓' + (count > 99 ? '99+' : count) });
        return;
      }
      if (watchUnseen > 0) { await chrome.action.setBadgeText({ text: watchUnseen > 99 ? '99+' : String(watchUnseen) }); return; }
      const tabCount = (await chrome.tabs.query({ windowType: 'normal' })).length;
      const text = tabCount > 999 ? '999+' : String(tabCount);
      await chrome.action.setBadgeText({ text: updateWaiting && text.length <= 3 ? text + '•' : text }); // (a newer version waits: a dot after the count)
    } catch {}
  }, 300);
}
updateBadge();
async function refreshUpdateWaiting() {
  const version = await badgeVersion(await currentPreferences()).catch(() => '');
  if (version === updateWaiting) return;
  updateWaiting = version;
  updateBadge();
  updateActionTitle();
}
refreshUpdateWaiting();
Promise.resolve(currentPreferences()).then(scheduleDailyCheck).catch(() => {});
// Its colour is that of the workspace in use (the tab group colours, as Chrome shows them on a light toolbar, with white or
// near-black text, whichever reads better on it), so the tabs you open are seen to join it; its own on All tabs. Read once
// the workspaces are (they are big), and set only when it changes (the browser keeps it while this worker sleeps).
const BADGE_OWN_COLORS = Object.freeze(['#1B2A4A', '#D2FF3C']);
const BADGE_WATCH_COLORS = Object.freeze(['#F59E0B', '#10131a']); // (changes of watched pages not seen yet)
const BADGE_DOWNLOAD_COLORS = Object.freeze(['#1a73e8', '#ffffff']); // (counting downloads)
const BADGE_COLORS = Object.freeze({
  grey: ['#5f6368', '#ffffff'], blue: ['#1a73e8', '#ffffff'], red: ['#d93025', '#ffffff'], yellow: ['#e37400', '#10131a'], green: ['#188038', '#ffffff'],
  pink: ['#d01884', '#ffffff'], purple: ['#9334e6', '#ffffff'], cyan: ['#007b83', '#ffffff'], orange: ['#c26401', '#10131a'],
});
let badgeColorTimer = null, badgeColored = '';
const FOCUS_BADGE_COLORS = Object.freeze({ focus: ['#c5221f', '#ffffff'], break: ['#188038', '#ffffff'] });
function updateBadgeColor() {
  clearTimeout(badgeColorTimer);
  badgeColorTimer = setTimeout(async () => {
    try {
      const [{ list, current }, focus] = await Promise.all([knownWorkspaces(), readFocus()]);
      const workspace = list.find((x) => x.id === current);
      const [background, text] = (focus && FOCUS_BADGE_COLORS[focus.phase]) || ((await downloadsOnBadge()) && BADGE_DOWNLOAD_COLORS) || (watchUnseen > 0 && BADGE_WATCH_COLORS) || (workspace && BADGE_COLORS[workspace.color]) || BADGE_OWN_COLORS;
      if (background === badgeColored) return;
      await chrome.action.setBadgeBackgroundColor({ color: background });
      badgeColored = background;
      await chrome.action.setBadgeTextColor({ color: text });
    } catch {}
  }, 300);
}
updateBadgeColor();
// The toolbar icon's tooltip names the workspace in use: "Windowful tabs · Shop (Alt+Q)" (as last read: they are big).
let titleTimer = null;
function updateActionTitle() {
  clearTimeout(titleTimer);
  titleTimer = setTimeout(async () => {
    try {
      await loadLang();
      const { list, current } = await knownWorkspaces();
      const workspace = list.find((x) => x.id === current);
      const title = workspace ? translate('actionTitleWorkspace', { name: (workspace.icon ? workspace.icon + ' ' : '') + workspace.name }) : translate('actionTitle');
      const watched = watchUnseen > 0 ? translate('watchActionTitle', { title, count: watchUnseen }) : title;
      await chrome.action.setTitle({ title: updateWaiting ? translate('updateActionTitle', { title: watched, version: updateWaiting }) : watched });
    } catch {}
  }, 300);
}
updateActionTitle();
// A worker that has just started is not sweeping: clear a "running" flag a dead worker left behind.
chrome.storage.session.get(KEY.SWEEP).then((sweepStorage) => {
  if (sweepStorage[KEY.SWEEP] && sweepStorage[KEY.SWEEP].running && !isSweeping()) chrome.storage.session.set({ [KEY.SWEEP]: { running: false, done: 0, total: 0 } });
}).catch(() => {});

chrome.permissions.onAdded.addListener((permissions) => {
  // The user just allowed site access they had withheld ("On click" in chrome://extensions):
  // put the shortcut listener into the tabs that are already open, and take a first preview.
  if (permissions.origins && permissions.origins.length) {
    chrome.tabs.query({ url: ['http://*/*', 'https://*/*', 'file://*/*'] }).then(injectPageScripts).catch(() => {});
    chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(([tab]) => tab && scheduleCapture(tab.windowId, 300)).catch(() => {});
  }
});

// ---------------------------------------------------------------- tab events
chrome.tabs.onActivated.addListener(async ({ tabId, windowId }) => {
  if (isSweeping()) return; // "Capture all previews" is visiting tabs: that is not the user's order of use
  closePictureInPictureOnReturn(tabId).catch(() => {});
  clearOverlayTab();
  forgetWoken(tabId).catch(() => {}); // a tab back from snooze has now been seen
  forgetChanged(tabId).catch(() => {}); // ...and one that changed in the background
  changedMarked.delete(tabId);
  forgetUnseen(tabId).catch(() => {}); // ...and one opened in the background
  let tab;
  try { tab = await chrome.tabs.get(tabId); } catch { return; }
  prepareSwitcher(tab);
  if (ownPage(tab.url) || ownPage(tab.pendingUrl)) return;
  touchMru(tabId);
  scheduleCapture(windowId);
  watchCycling(tab);
  workspaceTabActivated(tab).catch(() => {}); // (gone to a tab of another workspace: you are in that one now)
});

chrome.tabs.onCreated.addListener((tab) => {
  remember(tab); quietAt = Date.now(); updateBadge(); createdAt.set(tab.id, Date.now());
  noteUnseen(tab).catch(() => {});
  workspaceTabCreated(tab, currentPreferences).catch(() => {}); // (opened from a workspace's tab: in it too)
});

// What the closed-tabs log needs of a tab, with its group's name and colour when it is in one.
// A grouped tab waits for its group, one out of a group doesn't: an older snapshot can come in after a newer
// one, and is then dropped (only the latest remember() of each tab writes).
const rememberSequence = new Map(); // tabId -> number of its latest remember()
function remember(tab) {
  const sequence = (rememberSequence.get(tab.id) || 0) + 1;
  rememberSequence.set(tab.id, sequence);
  const groupPromise = tab.groupId >= 0 && chrome.tabGroups ? chrome.tabGroups.get(tab.groupId).catch(() => null) : null;
  Promise.resolve(groupPromise).then((group) => { if (rememberSequence.get(tab.id) === sequence) return rememberTab(tab, groupOf(group)); }).catch(() => {});
}
chrome.tabs.onUpdated.addListener((tabId, changes, tab) => {
  if (changes.url || changes.title || changes.favIconUrl || changes.groupId !== undefined) remember(tab);
  workspaceTabUpdated(tabId, changes, tab, currentPreferences).catch(() => {}); // (a workspace's tab takes it along to another page)
  // Its title or icon changed while nobody looked at it, once its page had settled: news (a build finished, a comment).
  if ((changes.title !== undefined || changes.favIconUrl !== undefined) && !tab.active && tab.status === 'complete' && !ownPage(tab.url)
    && Date.now() - (loadedAt.get(tabId) || 0) > LIMITS.CHANGED_SETTLE_MILLISECONDS) noteChanged(tabId).catch(() => {});
  if (changes.status === 'complete') loadedAt.set(tabId, Date.now());
  // A new tab's first page that is open already (Settings -> Switch to the open tab instead).
  if (changes.url && createdAt.has(tabId) && !firstPageSeen.has(tabId)) { firstPageSeen.add(tabId); if (Date.now() - createdAt.get(tabId) < LIMITS.DUPLICATE_NEW_TAB_MILLISECONDS) switchToOpenCopy(tab).catch(() => {}); }
  // Another page in the tab (not the same one with other details: its address up to the "?"): the text it showed is
  // forgotten, so neither the search nor related tabs find it by what it showed before.
  if (changes.url) readPageTexts().then(() => { const page = pageTexts.get(tabId); if (page && pagePath(page.url) !== pagePath(changes.url)) forgetPageText(tabId); });
  // Firefox: the site's icon, kept for the switcher (utils/favicons.js); Chrome draws them itself.
  if (IS_FIREFOX && tab.favIconUrl && (changes.favIconUrl || changes.status === 'complete')) keepFavicon(tab).catch(() => {});
  // A new page in the tab being looked at: prepare the switcher in it as soon as it exists (a moment after
  // the load starts, when the new document is usually there), and again once loaded in case it wasn't.
  if (tab.active && changes.status === 'loading') prepareSwitcher(tab, 250);
  else if (tab.active && changes.status === 'complete') prepareSwitcher(tab);
  // Chrome unloaded (or reloaded) this tab while we were running: that's a real "Sleeping" tab.
  if (typeof changes.discarded === 'boolean') markDiscarded(tabId, changes.discarded).catch(() => {});
  if (changes.discarded === true) forgetMedia(tabId).catch(() => {}); // unloaded: its media is gone (Chrome's controls drop it too)
  // Loading (a new page, a reload, or a page changing its own address, which Chrome may also count): what
  // was known about its media may be out of date. Forget it, and once loaded ask the tab's media-hook.js
  // copies what they play now: a new page has nothing (yet), a page that only changed its address still
  // has its media. Only tabs that had media are asked.
  // The forgetting is asynchronous, and 'complete' can come before it is done (a page changing its own
  // address loads in a few milliseconds): the tab is noted at once, and asked once both are done.
  if (changes.status === 'loading') {
    const before = mediaResync.get(tabId) || false;
    mediaResync.set(tabId, Promise.all([before, forgetMedia(tabId).catch(() => false)]).then(([hadMediaBefore, hadMediaNow]) => hadMediaBefore || hadMediaNow));
  }
  if (changes.status === 'complete' && mediaResync.has(tabId)) {
    const hadMediaPromise = mediaResync.get(tabId);
    mediaResync.delete(tabId);
    hadMediaPromise.then((hadMedia) => { if (hadMedia) resyncMedia(tabId); });
  }
  // The media downloader (utils/media-downloads.js): another address forgets what the last one loaded; a tab with deep search on gets its hook as each page starts.
  if (changes.url && !ownPage(changes.url)) mediaPageChanged(tabId, changes.url).catch(() => {});
  if (changes.status === 'loading' && INJECTABLE.test(tab.url || '')) mediaTabLoading(tabId, tab.url).catch(() => {});
  if (changes.status === 'complete' && tab.active && !isSweeping()) {
    scheduleCapture(tab.windowId, 450);
    offerFlyout(tab);
  }
  liveReloadTabUpdated(tabId, changes, tab, liveReloadTexts).catch(() => {}); // (live reload goes on in the page loaded again, or ends on another site)
});
chrome.windows.onRemoved.addListener((windowId) => { updateBadge(); openedStates.delete(windowId); workspaceWindowRemoved(windowId).catch(() => {}); });
chrome.windows.onCreated.addListener(() => { workspaceWindowCreated().catch(() => {}); }); // (the browser runs on: a window closed as the last one was closed for good)

// Previews are keyed by URL, so a closed or replaced tab keeps its preview
// (it's what "Recently closed" shows); old ones expire in cleanupPreviews().
// Every closed tab goes into our own 7-day log, including tabs that close with
// their window (isWindowClosing): the switcher drops those from the list when
// Chrome still holds the whole window as one "Window" card.
chrome.tabs.onRemoved.addListener((tabId, removeInfo) => {
  quietAt = Date.now(); // Chrome now shows the closed tab's neighbour: not a Ctrl+Tab step
  updateBadge();
  removeFromMru(tabId);
  rememberSequence.delete(tabId); // a remember() still waiting for its group writes nothing now
  markDiscarded(tabId, false).catch(() => {});
  logClosedTab(tabId).catch(() => {});
  forgetMedia(tabId).catch(() => {});
  mediaResync.delete(tabId);
  forgetWoken(tabId).catch(() => {});
  forgetChanged(tabId).catch(() => {});
  changedMarked.delete(tabId);
  forgetUnseen(tabId).catch(() => {});
  forgetPageText(tabId);
  forgetTabMedia(tabId);
  linkPreviewTabRemoved(tabId);
  liveReloadTabRemoved(tabId).catch(() => {});
  responsiveTabRemoved(tabId);
  pageErrorsTabRemoved(tabId).catch(() => {});
  loadedAt.delete(tabId);
  createdAt.delete(tabId);
  firstPageSeen.delete(tabId);
  workspaceTabRemoved(tabId, removeInfo).catch(() => {}); // (a workspace's tab stays in it, closed; one that joined it and closed with its window too)
});
// Closes are logged in batches a moment later (logClosedTab): write a waiting one before Chrome stops the worker, and
// what was seen of the workspaces' tabs.
if (chrome.runtime.onSuspend) chrome.runtime.onSuspend.addListener(() => { flushClosedTabs().catch(() => {}); workspaceWriteTabs().catch(() => {}); });

chrome.tabs.onReplaced.addListener((addedId, removedId) => {
  workspaceTabReplaced(addedId, removedId).catch(() => {});
  replaceInMru(removedId, addedId);
  rememberSequence.delete(removedId);
  forgetTabMeta(removedId).catch(() => {});
  moveDiscarded(removedId, addedId).catch(() => {});
  moveUnseen(removedId, addedId).catch(() => {});
  forgetTabMedia(removedId);
  chrome.tabs.get(addedId).then(remember).catch(() => {});
});
// The media downloader: every response a tab gets, sorted out by its headers (what is media is kept for the tab's list), and
// downloads asked to be shown in their folder once done.
chrome.webRequest.onResponseStarted.addListener(noteMediaResponse, { urls: ['<all_urls>'] }, ['responseHeaders']);
// Page errors (while it collects): a tab's requests answered with an error, or that failed.
chrome.webRequest.onResponseStarted.addListener((details) => { notePageResponse(details).catch(() => {}); }, { urls: ['<all_urls>'] });
chrome.webRequest.onErrorOccurred.addListener((details) => { notePageRequestError(details).catch(() => {}); }, { urls: ['<all_urls>'] });
chrome.downloads.onChanged.addListener((delta) => {
  downloadChanged(delta).catch(() => {});
  downloadWatchChanged(delta).catch(() => {});
  resumeChanged(delta).catch(() => {});
  turboDownloadChanged(delta).catch(() => {});
  recordDownloadChanged(delta).catch(() => {});
  if (delta && delta.state && delta.state.current !== 'in_progress') { planTick().catch(() => {}); downloadEnded().catch(() => {}); }
});
chrome.downloads.onCreated.addListener((item) => { downloadCreated(item).catch(() => {}); });
// The download manager (utils/download-watch.js): the toolbar icon while downloads run, the rules, what a finished one does.
watchDownloads({ preferences: currentPreferences, badgeChanged: () => { updateBadge(); updateBadgeColor(); }, finished: downloadFinished });
// ...its own downloads (utils/download-center.js), in turbo (utils/turbo.js), auto-resumed (utils/download-resume.js) and
// planned (utils/download-planner.js); each moment of them may be said on the page (downloadEvent).
const runningDownloads = async () => activeDownloads().count + (await turboRunning());
watchCenter({ preferences: currentPreferences, referer: useReferer, tab: (url, tabId) => rememberDownloadTab('url:' + url, tabId) });
watchTurbo({
  preferences: currentPreferences, referer: useReferer, event: downloadEvent,
  fallback: (options, job) => startDownload({ ...options, referrer: job.referrer, tabId: job.tabId >= 0 ? job.tabId : undefined, turbo: false }),
});
watchResume({ preferences: currentPreferences, event: (kind, item) => downloadEvent(kind, browserDownloadEvent(item)) });
// ...and live stream recordings (utils/recordings.js), said on the page as they start and stop.
watchRecordings({ referer: useReferer, event: (kind, details) => { recordingNote(kind, details).catch(() => {}); } });
watchPlan({
  preferences: currentPreferences, running: runningDownloads, event: downloadEvent,
  start: (entry) => startDownload({ url: entry.url, filename: entry.filename, referrer: entry.referrer, turbo: entry.turbo, planId: entry.id }),
});
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === TURBO_ALARM) turboWatch().catch(() => {});
  else if (alarm.name === DOWNLOAD_RETRY_ALARM) resumeDue().catch(() => {});
  else if (alarm.name === DOWNLOAD_PLAN_ALARM) planTick().catch(() => {});
});
chrome.runtime.onStartup.addListener(() => { resumeOnStartup().catch(() => {}); turboWatch().catch(() => {}); recordWatch().catch(() => {}); planTick().catch(() => {}); });
// The connection back: whatever waits for it goes on at once (the worker hears it while it runs; else the alarms do it).
if (typeof self !== 'undefined' && self.addEventListener) self.addEventListener('online', () => { resumeDue({ all: true }).catch(() => {}); turboWatch({ now: true }).catch(() => {}); });
if (chrome.idle) chrome.idle.onStateChanged.addListener(() => { planTick().catch(() => {}); });
turboWatch().catch(() => {}); // (the worker started again: the turbo downloads that stopped with it go on, what is due starts)
recordWatch().catch(() => {});
planTick().catch(() => {});
const DOWNLOAD_NOTIFICATION = 'tabazing-download:';

// The tab each of the extension's own downloads was started from (its notes go there): by address as it starts, by its
// download's id once the browser has one.
const DOWNLOAD_TABS_MAX = 200;
let downloadTabsWriting = Promise.resolve();
const readDownloadTabs = async () => (await chrome.storage.session.get(KEY.DOWNLOAD_TABS).catch(() => ({})))[KEY.DOWNLOAD_TABS] || {};
function rememberDownloadTab(key, tabId, forget = '') {
  if (!Number.isInteger(tabId) || tabId < 0) return downloadTabsWriting;
  downloadTabsWriting = downloadTabsWriting.then(async () => {
    const tabs = await readDownloadTabs();
    if (forget) delete tabs[forget];
    tabs[key] = tabId;
    await chrome.storage.session.set({ [KEY.DOWNLOAD_TABS]: Object.fromEntries(Object.entries(tabs).slice(-DOWNLOAD_TABS_MAX)) }).catch(() => {});
  }).catch(() => {});
  return downloadTabsWriting;
}
async function downloadCreated(item) {
  if (item.byExtensionId === chrome.runtime.id) {
    const tabs = await readDownloadTabs();
    const tabId = tabs['url:' + item.url];
    if (Number.isInteger(tabId)) await rememberDownloadTab(String(item.id), tabId, 'url:' + item.url);
  }
  if (!/^(blob|data):/i.test(item.url || '')) downloadEvent('started', browserDownloadEvent(item)); // (not a turbo download's file, nor one the download page put together)
}
const browserDownloadEvent = (item) => ({
  id: String(item.id), downloadId: item.id, name: downloadName(item), own: item.byExtensionId === chrome.runtime.id, incognito: !!item.incognito,
  canResume: !!item.canResume, path: item.filename || '', retryAt: item.retryAt || 0,
});
// A download finished: what Settings -> Downloads -> "When a download finishes" asks for, and its note. (One that failed is
// said by auto-resume, which knows whether it will be tried again.)
async function downloadFinished(item, ok) {
  if (!ok) return;
  const event = browserDownloadEvent(item);
  downloadEvent('finished', event);
  const preferences = await currentPreferences();
  const after = preferences.downloadAfter || [];
  if (after.includes('show')) chrome.downloads.show(item.id);
  if (after.includes('notify')) await downloadNotification('finished:' + item.id, translate('downloadToastFinished', { count: 1, name: event.name }), item.filename || '');
  const tabId = (await readDownloadTabs())[String(item.id)];
  if (after.includes('copy') && item.filename) {
    const tab = await noteTab(tabId, item.incognito);
    if (tab) await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [0] }, func: copyInPage, args: [item.filename] }).catch(() => {});
  }
  if (after.includes('close') && Number.isInteger(tabId)) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (tab && !ownPage(tab.url)) await chrome.tabs.remove(tabId).catch(() => {});
  }
}
// The last one running finished: what Settings -> Downloads -> "When all downloads have finished" asks for.
let downloadsWereRunning = false;
async function downloadEnded() {
  const running = await runningDownloads();
  if (running) { downloadsWereRunning = true; return; }
  const preferences = await currentPreferences();
  const plan = await readPlan();
  if (plan.some((entry) => entry.queued)) return;
  downloadsWereRunning = false;
  await loadLang();
  if (preferences.downloadQueueDone === 'sound') await chime();
  else if (preferences.downloadQueueDone === 'notify') await downloadNotification('queue-done', translate('downloadToastQueueDone'), '');
  else if (preferences.downloadQueueDone === 'toast') {
    const tab = await noteTab(null, false);
    if (tab) await showDownloadNotes(tab, [{ key: 'queue-done', kind: 'queue', tone: 'success', text: translate('downloadToastQueueDone'), actions: [{ action: 'manager', label: translate('downloadToastManager'), ids: [] }] }]);
  }
}
async function downloadNotification(id, title, message) {
  if (!chrome.notifications || !(await chrome.permissions.contains({ permissions: ['notifications'] }).catch(() => false))) return;
  await loadLang();
  await Promise.resolve(chrome.notifications.create(DOWNLOAD_NOTIFICATION + id, {
    type: 'basic', iconUrl: chrome.runtime.getURL('icons/icon128.png'), title, message: message || translate('downloadsManager'), priority: 0,
  })).catch(() => {});
}
// A download's notification clicked: its file shown in its folder (the download page for "all have finished").
async function downloadNotificationClicked(notificationId) {
  if (typeof notificationId !== 'string' || !notificationId.startsWith(DOWNLOAD_NOTIFICATION)) return;
  Promise.resolve(chrome.notifications.clear(notificationId)).catch(() => {});
  const id = Number(notificationId.slice(DOWNLOAD_NOTIFICATION.length).replace(/^finished:/, ''));
  if (Number.isInteger(id)) chrome.downloads.show(id);
  else await openDownloadPage(await menuTab(), true);
}

// ------------------------------------------------------------- the notes on the page about downloads (download-toast.js)
// Each moment of a download (started, finished, failed, interrupted and to resume, resumed, planned) Settings ask to be said
// is collected for a moment, then said together on the page it was started from (else the one on screen) as one note per
// kind ("5 downloads finished"), with its buttons. Nothing on the browser's own pages, nor a private window's download
// on a page outside it.
let downloadEvents = [];
let downloadEventsTimer = 0;
const toastedDownloads = new Set(); // the ids the notes on screen may ask about (their buttons)
function downloadEvent(kind, details) {
  if (kind === 'saving') { // (a turbo download's file handed to the browser: its notes go where the turbo one's went)
    if (Number.isInteger(details.tabId) && details.tabId >= 0 && Number.isInteger(details.downloadId)) rememberDownloadTab(String(details.downloadId), details.tabId);
    return;
  }
  downloadEvents.push({ ...details, kind });
  clearTimeout(downloadEventsTimer);
  downloadEventsTimer = setTimeout(() => { sayDownloadEvents().catch(() => {}); }, TOAST_BURST_MILLISECONDS);
}
async function noteTab(tabId, incognito) {
  let tab = Number.isInteger(tabId) ? await chrome.tabs.get(tabId).catch(() => null) : null;
  if (!tab || !tab.active) tab = await menuTab();
  if (!tab || !INJECTABLE.test(tab.url || '') || ownPage(tab.url) || !!tab.incognito !== !!incognito) return null;
  return tab;
}
async function sayDownloadEvents() {
  const events = downloadEvents;
  downloadEvents = [];
  const preferences = await currentPreferences();
  const wanted = events.filter((event) => wantsToast(preferences, event));
  if (!wanted.length) return;
  await loadLang();
  const tabs = await readDownloadTabs();
  const byTab = new Map();
  for (const event of wanted) {
    const tab = await noteTab(Number.isInteger(event.tabId) && event.tabId >= 0 ? event.tabId : tabs[event.id], event.incognito);
    if (!tab) continue;
    if (!byTab.has(tab.id)) byTab.set(tab.id, { tab, events: [] });
    byTab.get(tab.id).events.push(event);
  }
  for (const { tab, events: list } of byTab.values()) await showDownloadNotes(tab, groupToastEvents(list).map(downloadNote));
}
const timeFormat = (time) => { try { return new Intl.DateTimeFormat(uiLang(), { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(time)); } catch { return new Date(time).toLocaleString(); } };
// One kind's note: its words and its buttons.
function downloadNote(group) {
  const { kind, count, ids, last } = group;
  const name = last.name || '';
  const one = count === 1;
  const only = ids[0];
  const browser = one && /^\d+$/.test(only);
  const button = (action, label, list = ids) => ({ action, label, ids: list });
  ids.forEach((id) => toastedDownloads.add(id));
  while (toastedDownloads.size > 500) toastedDownloads.delete(toastedDownloads.values().next().value);
  const manager = button('manager', translate('downloadToastManager'), []);
  switch (kind) {
    case 'started':
      return { key: 'started', kind, tone: 'info', text: translate('downloadToastStarted', { count, name }), actions: one ? [button('cancel', translate('downloadToastCancel'))] : [manager] };
    case 'finished': {
      const actions = browser ? [button('open', translate('downloadToastOpen')), button('show', translate('downloadToastShow'))] : [manager];
      if (browser && last.path) actions.push({ action: 'copy', label: translate('downloadToastCopyPath'), text: last.path });
      return { key: 'finished', kind, tone: 'success', text: translate('downloadToastFinished', { count, name }), actions };
    }
    case 'failed':
      return { key: 'failed', kind, tone: 'error', text: translate('downloadToastFailed', { count, name }), actions: one && !only.startsWith('plan:') ? [button('retry', translate('downloadToastRetry')), manager] : [manager] };
    case 'interrupted':
      return { key: 'interrupted', kind, tone: 'error', text: translate('downloadToastInterrupted', { count, name }), actions: [button('resume', translate('downloadToastResume')), button('cancel', translate('downloadToastCancel'))] };
    case 'resumed':
      return { key: 'resumed', kind, tone: 'info', text: translate('downloadToastResumed', { count, name }), actions: [] };
    default:
      return { key: 'scheduled', kind, tone: 'info', text: translate('downloadToastScheduled', { count, name, time: timeFormat(last.at || Date.now()) }), actions: one ? [button('start', translate('downloadToastStartNow')), button('cancel', translate('downloadToastCancel'))] : [manager] };
  }
}
async function showDownloadNotes(tab, notes) {
  if (!notes.length) return;
  const target = { tabId: tab.id, frameIds: [0] };
  try {
    await chrome.scripting.executeScript({ target, files: ['utils/draggable.js', 'utils/page-tool-ui.js', 'download-toast.js'] });
    await chrome.scripting.executeScript({
      target, args: [{ notes, ...pageDirection(), labels: { dismiss: translate('dismiss'), region: translate('downloadToastRegion'), move: translate('popupMove'), moveTip: translate('popupMoveTip') } }],
      func: (message) => (globalThis.__tabazingDownloadToast ? globalThis.__tabazingDownloadToast.show(message) : false),
    });
  } catch {} // (a page the browser lets no extension into)
}
// A recording started, stopped or failed (utils/recordings.js): said on the page it was started from (else the one on screen),
// whatever Settings ask of the other downloads' notes: a recording goes on unseen until it is stopped.
async function recordingNote(kind, details) {
  await loadLang();
  const tab = await noteTab(details.tabId >= 0 ? details.tabId : null, details.incognito);
  if (!tab) return;
  toastedDownloads.add(details.id);
  const name = details.name || '';
  const manager = { action: 'manager', label: translate('downloadToastManager'), ids: [] };
  let note;
  if (kind === 'record-started') note = { key: details.id, kind: 'started', tone: 'info', text: translate('recordToastStarted', { name }), actions: [{ action: 'record-stop', label: translate('recordStop'), ids: [details.id] }, manager] };
  else if (kind === 'record-stopped') {
    const why = translate('recordReason', { reason: ['time', 'size', 'ended', 'error'].includes(details.reason) ? details.reason : 'manual' });
    note = { key: details.id, kind: 'finished', tone: details.gaps ? 'error' : 'success', text: translate('recordToastStopped', { name, size: formatBytes(details.size || 0, uiLang()), why, gaps: details.gaps || 0 }), actions: [manager] };
  } else note = { key: details.id, kind: 'failed', tone: 'error', text: translate('recordToastFailed', { name, protected: details.drm && details.drm.length ? 'yes' : 'no' }), actions: [manager] };
  await showDownloadNotes(tab, [note]);
}
// A note's button (MESSAGE.DOWNLOAD_TOAST_ACTION): only about the downloads a note was shown for.
async function downloadNoteAction(message, tab) {
  const ids = (Array.isArray(message.ids) ? message.ids : []).map(String).filter((id) => toastedDownloads.has(id)).slice(0, 50);
  if (message.action === 'manager') return openDownloadPage(tab, true);
  if (message.action === 'gallery-review') {
    if (ids.some((id) => id.startsWith('gallery:'))) trigger(0, tab, 'icon', false, false, '', 'downloads:gallery');
    return null;
  }
  for (const id of ids) {
    const number = /^\d+$/.test(id) ? Number(id) : null;
    const turbo = id.startsWith('turbo:') ? id.slice(6) : '';
    const plan = id.startsWith('plan:') ? id.slice(5) : '';
    if (message.action === 'record-stop' && id.startsWith('record:')) await recordAction({ action: 'record-stop', id: id.slice(7) });
    else if (message.action === 'open' && number !== null) await Promise.resolve(chrome.downloads.open(number)).catch(() => chrome.downloads.show(number)); // (it may want a click of the browser's own)
    else if (message.action === 'show' && number !== null) chrome.downloads.show(number);
    else if (message.action === 'retry' || message.action === 'resume') {
      if (number !== null) await downloadsAction({ action: 'retry', id: number });
      else if (turbo) await turboAction({ action: 'turbo-resume', id: turbo });
    } else if (message.action === 'cancel') {
      if (number !== null) await chrome.downloads.cancel(number).catch(() => {});
      else if (turbo) await turboAction({ action: 'turbo-cancel', id: turbo });
      else if (plan) await planAction({ action: 'plan-remove', id: plan });
    } else if (message.action === 'start' && plan) await planAction({ action: 'plan-start', id: plan });
  }
  return null;
}
// A group renamed or recoloured: its tabs' entries follow.
if (chrome.tabGroups) chrome.tabGroups.onUpdated.addListener((group) => {
  chrome.tabs.query({ groupId: group.id }).then((tabs) => tabs.forEach((tab) => rememberTab(tab, groupOf(group)).catch(() => {}))).catch(() => {});
});

// ------------------------------------------------------------- named windows (utils/window-names.js)
// A named window is recognized by its first tabs' addresses: they are kept current, a moment after its tabs change
// (a burst of changes writes once). When the browser starts again each name goes back to the window it was given to,
// once the browser has put its windows back (and to a window that comes back later, for a day). A window closed while
// others stay open loses its name, a moment later (the browser quitting may close its windows one by one first). So is a
// window opened for a workspace (utils/workspace-tabs.js).
const WINDOW_URLS_MILLISECONDS = 2000, WINDOW_GONE_MILLISECONDS = 10000;
let namedWindows = null; // Promise of the named windows' ids (a Set), kept current from storage.onChanged
const windowNamesRead = () => (namedWindows = namedWindows || getWindowNames().then((names) => new Set(Object.keys(windowNamesOf(names)).map(Number)), () => new Set()));
const windowUrlsTimers = new Map(); // windowId -> its refresh, waiting for the tabs to settle
function windowTabsChanged(windowId) {
  if (!Number.isInteger(windowId) || windowId < 0) return;
  workspaceWindowTabsChanged(windowId).catch(() => {});
  windowNamesRead().then((named) => {
    if (!named.has(windowId)) return;
    clearTimeout(windowUrlsTimers.get(windowId));
    windowUrlsTimers.set(windowId, setTimeout(() => {
      windowUrlsTimers.delete(windowId);
      chrome.tabs.query({ windowId }).then((tabs) => updateWindowUrls(windowId, windowUrls(tabs))).catch(() => {});
    }, WINDOW_URLS_MILLISECONDS));
  });
}
let rematchTimer = 0;
function rematchWindowsSoon() {
  clearTimeout(rematchTimer);
  rematchTimer = setTimeout(async () => {
    try {
      const windows = await chrome.windows.getAll({ populate: true, windowTypes: ['normal'] });
      await rematchWindowNames(windows.map((window) => ({ id: window.id, urls: windowUrls(window.tabs || []) })));
    } catch {}
  }, LIMITS.STARTUP_OPEN_MILLISECONDS); // (as long as the browser takes to put its tabs back)
}
const namesWaiting = () => getWindowNames().then((names) => Object.values(names).some((entry) => entry.pending), () => false);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[KEY.WINDOW_NAMES]) namedWindows = Promise.resolve(new Set(Object.keys(windowNamesOf(cleanWindowNames(changes[KEY.WINDOW_NAMES].newValue))).map(Number)));
});
chrome.tabs.onCreated.addListener((tab) => windowTabsChanged(tab.windowId));
chrome.tabs.onUpdated.addListener((tabId, changes, tab) => { if (changes.url) windowTabsChanged(tab.windowId); });
chrome.tabs.onRemoved.addListener((tabId, removeInfo) => { if (!removeInfo.isWindowClosing) windowTabsChanged(removeInfo.windowId); });
chrome.tabs.onMoved.addListener((tabId, moveInfo) => windowTabsChanged(moveInfo.windowId));
chrome.tabs.onAttached.addListener((tabId, attachInfo) => windowTabsChanged(attachInfo.newWindowId));
chrome.tabs.onDetached.addListener((tabId, detachInfo) => windowTabsChanged(detachInfo.oldWindowId));
chrome.windows.onRemoved.addListener((windowId) => {
  windowNamesRead().then((named) => {
    if (!named.has(windowId)) return;
    setTimeout(async () => {
      const others = await chrome.windows.getAll({ windowTypes: ['normal'] }).catch(() => []);
      await windowNameClosed(windowId, others.length > 0).catch(() => {});
    }, WINDOW_GONE_MILLISECONDS);
  });
});
chrome.windows.onCreated.addListener(() => { namesWaiting().then((waiting) => { if (waiting) rematchWindowsSoon(); }); });
chrome.runtime.onStartup.addListener(() => markWindowNamesPending().then((waiting) => { if (waiting) rematchWindowsSoon(); }).catch(() => {}));
namesWaiting().then((waiting) => { if (waiting) rematchWindowsSoon(); }); // (a worker that stopped while some waited)

// ------------------------------------------------------------- the "use Alt+Q" nudge
// Chrome never tells extensions about Ctrl+Tab / Ctrl+PgDn. What it looks like from here: several
// switches in a row, each to the tab right next to the previous one, each within a moment. When
// that happens a second time in a day, a small note says Alt+Q shows every tab at once. Rare by
// design: once a day at most, three times ever, never soon after using Windowful tabs, never again once
// the habit is there (NUDGE in constants.js), and "Don't show again" ends it.
let quietAt = 0;   // a tab was just opened or closed, or Windowful tabs just switched: the next activation isn't the user cycling
const steps = new Map(); // windowId -> { index, t, n }
async function watchCycling(tab) {
  const now = Date.now();
  const previousStep = steps.get(tab.windowId);
  let runLength = 0;
  if (previousStep && now - previousStep.t < NUDGE.STEP_MILLISECONDS && now - quietAt > NUDGE.QUIET_AFTER_EVENT_MILLISECONDS && tab.index !== previousStep.index) {
    const distance = Math.abs(tab.index - previousStep.index);
    let adjacent = distance === 1;
    if (!adjacent && (tab.index === 0 || previousStep.index === 0)) { // Ctrl+Tab wraps from the last tab to the first
      const count = await chrome.tabs.query({ windowId: tab.windowId }).then((x) => x.length).catch(() => 0);
      adjacent = distance === count - 1;
    }
    if (adjacent) runLength = previousStep.n + 1;
  }
  steps.set(tab.windowId, { index: tab.index, t: now, n: runLength });
  // A run: wait until the switching stops, then speak up on the tab the user landed on.
  if (runLength >= NUDGE.RUN_STEPS || (settleTimer && settleWindow === tab.windowId)) {
    clearTimeout(settleTimer);
    settleWindow = tab.windowId;
    settleTimer = setTimeout(async () => {
      settleTimer = null;
      const [activeTab] = await chrome.tabs.query({ active: true, windowId: settleWindow }).catch(() => []);
      if (activeTab) onCyclingRun(activeTab).catch(() => {});
    }, NUDGE.SETTLE_MILLISECONDS);
  }
}
let settleTimer = null, settleWindow = null;
// The language of the cards put on pages (the nudge, the first-run flyout), and its direction: Arabic and Hebrew right to left.
const pageDirection = () => ({ dir: isRtl() ? 'rtl' : 'ltr', lang: uiLang() });
async function onCyclingRun(tab) {
  const now = Date.now();
  const today = dayOf(now);
  const nudgeState = await updateNudge((x) => ({ ...x, day: today, runs: x.day === today ? x.runs + 1 : 1 }));
  if (nudgeState.never || nudgeState.shown >= NUDGE.MAX || now - nudgeState.last < NUDGE.GAP_MILLISECONDS || nudgeState.runs < NUDGE.RUNS_BEFORE) return;
  const [reviewState, onboardState, lastOpenStorage] = await Promise.all([getReview(), getOnboard(), chrome.storage.session.get(KEY.LAST_OPEN)]);
  if (reviewState.opens >= NUDGE.HABIT_OPENS) return updateNudge((x) => ({ ...x, never: true }));
  if (now - (lastOpenStorage[KEY.LAST_OPEN] || 0) < NUDGE.AFTER_USE_MILLISECONDS) return;
  if (onboardState.at && now - onboardState.at < LIMITS.FLYOUT_WINDOW_MILLISECONDS) return; // the first-run flyout is still doing this job
  if (!tab.active || !INJECTABLE.test(tab.url || '') || tab.incognito) return;
  const isMac = await chrome.runtime.getPlatformInfo().then((platform) => platform.os === 'mac').catch(() => false);
  await loadLang();
  const key = isMac ? 'Option+Q' : 'Alt+Q';
  const text = { title: translate('nudgeTitle'), body: translate('nudgeBody', { key }), tryIt: translate('nudgeTry'), ok: translate('nudgeOk'), never: translate('nudgeNever'), close: translate('dismiss'), ...pageDirection() };
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: injectNudge, args: [MESSAGE.NUDGE, NUDGE.SHOW_MILLISECONDS, text, key] });
  await updateNudge((x) => ({ ...x, shown: x.shown + 1, last: now }));
}

// Runs inside the page (isolated world), like the first-run flyout: closed shadow root, textContent only.
function injectNudge(type, showMilliseconds, text, key) {
  if (window.__tabazingNudge) return;
  const host = document.createElement('div');
  host.dataset.testid = 'nudge-host';
  host.style.cssText = 'all:initial;position:fixed;bottom:20px;z-index:2147483646;' + (text.dir === 'rtl' ? 'left:20px' : 'right:20px');
  const root = host.attachShadow({ mode: 'closed' });
  // A card in the switcher's look (today's Material UI, dark), the same on every page.
  const css = `
    .c{position:relative;font:400 14px/1.43 Roboto,"Segoe UI",system-ui,-apple-system,sans-serif;color:#f2f4f8;background:#151b25;border:1px solid #242c39;
       width:320px;padding:18px 18px 14px;border-radius:14px;box-shadow:0 4px 10px rgba(0,0,0,.35),0 14px 36px rgba(0,0,0,.55);
       animation:in .25s cubic-bezier(.05,.7,.1,1) both}
    @keyframes in{from{transform:translateY(12px);opacity:0}to{transform:none;opacity:1}}
    .t{font-weight:600;font-size:16px;line-height:24px;margin-block:0 6px;margin-inline:0 32px}.p{margin:0 0 14px;color:#a2acbd}
    kbd{font:500 12px ui-monospace,Consolas,monospace;background:#1e2532;color:#f2f4f8;border:1px solid #3a4557;border-bottom-width:2px;border-radius:5px;padding:1px 6px}
    .r{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
    .b{font:inherit;font-weight:500;font-size:13px;height:32px;padding:0 12px;border:1px solid #242c39;border-radius:8px;background:#11161e;color:#f2f4f8;cursor:pointer}
    .b:hover{background:#1e2532;border-color:#3a4557}
    .b.p1{background:linear-gradient(to bottom,#a4e0fc,#7DD3FC);border-color:#4f9fc2;color:#0b2733;box-shadow:inset 0 1px 0 rgba(255,255,255,.3)}.b.p1:hover{background:#7DD3FC}
    .q{background:none;border-color:transparent;color:#a2acbd}.q:hover{background:rgba(162,172,189,.1);border-color:transparent}
    .x{position:absolute;top:10px;inset-inline-end:10px;width:32px;height:32px;border:0;border-radius:8px;background:none;font-size:18px;line-height:1;cursor:pointer;color:#a2acbd}
    .x:hover{background:rgba(162,172,189,.1);color:#f2f4f8}
    button:focus-visible{outline:3px solid rgba(125,211,252,.5);outline-offset:2px}`;
  try { const sheet = new CSSStyleSheet(); sheet.replaceSync(css); root.adoptedStyleSheets = [sheet]; }
  catch { const style = document.createElement('style'); style.textContent = css; root.append(style); }
  const box = document.createElement('div'); box.className = 'c'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', text.title); box.dataset.testid = 'nudge';
  box.dir = text.dir || 'ltr'; box.lang = text.lang || ''; // (all:initial on the host resets the page's direction)
  const titleParagraph = document.createElement('p'); titleParagraph.className = 't'; titleParagraph.textContent = text.title; titleParagraph.dataset.testid = 'nudge-title';
  const bodyParagraph = document.createElement('p'); bodyParagraph.className = 'p'; bodyParagraph.dataset.testid = 'nudge-body';
  const [before, after] = text.body.split(key);
  const keyElement = document.createElement('kbd'); keyElement.textContent = key; keyElement.dataset.testid = 'nudge-key';
  bodyParagraph.append(before || '', keyElement, after || '');
  const row = document.createElement('div'); row.className = 'r'; row.dataset.testid = 'nudge-buttons';
  const makeButton = (label, className, action) => {
    const button = document.createElement('button'); button.type = 'button'; button.className = className; button.textContent = label; button.dataset.testid = 'nudge-' + action;
    button.addEventListener('click', (event) => { if (!event.isTrusted) return; done(); chrome.runtime.sendMessage({ type, action }).catch(() => {}); });
    return button;
  };
  row.append(makeButton(text.tryIt, 'b p1', 'try'), makeButton(text.ok, 'b', 'ok'), makeButton(text.never, 'b q', 'never'));
  const x = document.createElement('button'); x.type = 'button'; x.className = 'x'; x.setAttribute('aria-label', text.close); x.textContent = '\u00d7'; x.dataset.testid = 'nudge-close';
  x.addEventListener('click', () => done());
  box.append(titleParagraph, bodyParagraph, row, x); root.append(box);
  // It goes away by itself, but not while the pointer or the keyboard focus is on it; Esc closes it.
  let timer = setTimeout(() => done(), showMilliseconds);
  const hold = () => clearTimeout(timer);
  const release = () => { clearTimeout(timer); if (!box.matches(':hover') && !box.contains(root.activeElement)) timer = setTimeout(() => done(), showMilliseconds); };
  box.addEventListener('mouseenter', hold); box.addEventListener('focusin', hold);
  box.addEventListener('mouseleave', release); box.addEventListener('focusout', () => setTimeout(release, 0));
  box.addEventListener('keydown', (event) => { if (event.key === 'Escape') { event.stopPropagation(); done(); } });
  function done() { clearTimeout(timer); host.remove(); delete window.__tabazingNudge; }
  window.__tabazingNudge = { host };
  (document.body || document.documentElement).append(host);
}

chrome.windows.onFocusChanged.addListener(async (windowId) => {
  if (windowId === chrome.windows.WINDOW_ID_NONE || isSweeping()) return;
  try {
    const [tab] = await chrome.tabs.query({ active: true, windowId });
    if (tab && !ownPage(tab.url)) {
      touchMru(tab.id);
      scheduleCapture(windowId);
      workspaceTabActivated(tab).catch(() => {}); // (gone to a window whose tab is another workspace's: you are in that one now)
    }
  } catch {}
});

// ------------------------------------------------------------- setup (idempotent)
// If Chrome left the shortcut unassigned (another extension or app owns it, or a policy
// blocks it), say so in the worker console instead of failing silently.
async function checkShortcut() {
  try {
    const commands = await chrome.commands.getAll();
    const main = commands.find((command) => command.name === 'open-switcher');
    if (!main || !main.shortcut) console.warn('[Windowful tabs] The Alt+Q shortcut is not assigned. Set it at chrome://extensions/shortcuts (the in-page Alt+Q fallback still works on web pages).');
  } catch {}
}

// One at a time, so a window of many tabs doesn't fetch all their icons at once.
async function keepFavicons(tabs) {
  for (const tab of tabs) await keepFavicon(tab).catch(() => {});
}
async function setup({ fresh = false } = {}) {
  checkShortcut();
  // After an install/update every tab already exists, so it's safe to expire old previews now.
  // At browser start Chrome may still be restoring tabs (their previews must count as "in use"),
  // so there the cleanup is left to the save path, which waits a minute (maybeCleanup in store.js).
  if (fresh) cleanupPreviews().catch(() => {});
  cleanupClosedLog().catch(() => {}); // ...and the 7-day closed-tab log
  Promise.all([chrome.tabs.query({ windowType: 'normal' }), chrome.tabGroups ? chrome.tabGroups.query({}).catch(() => []) : []]) // what each open tab is, for the log
    .then(([tabs, groups]) => {
      if (IS_FIREFOX) keepFavicons(tabs); // (Firefox: the icons of the sites already open)
      return rememberTabs(tabs, new Map(groups.map((group) => [group.id, groupOf(group)])));
    }).catch(() => {});
  rebindWorkspaceTabs().catch(() => {}); // (each open tab at a workspace's tab's address is that tab again)
  const active = await chrome.tabs.query({ active: true, windowType: 'normal' });
  await seedMru(active.map((tab) => tab.id));
  const [focused] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (focused) scheduleCapture(focused.windowId, 200);
}

chrome.runtime.onStartup.addListener(async () => {
  await markBoot().catch(() => {}); // start of a browser session: tab ids and the "slept" list are new
  clearLinkPreviews().catch(() => {}); // (no link preview is open, and none of its rules stays)
  clearResponsiveViews(); // (nor a Responsive views page: their rules went with the previews')
  syncPageErrorScripts().catch(() => {});
  await setup();
  // Settings → "Open Windowful tabs when Chrome starts": once Chrome has put the tabs back, show them all.
  const preferences = await getPreferences().catch(() => ({ startup: false }));
  if (preferences.startup) setTimeout(() => trigger(1, null, 'startup'), LIMITS.STARTUP_OPEN_MILLISECONDS);
});
chrome.runtime.onInstalled.addListener(async (details) => {
  // "What’s new" shows the notes of the versions after the one updated from, once (switcher.js firstRun): kept first
  // thing, before a switcher opened right after the update looks. A fresh install has nothing new (seen: below).
  if (details.reason === 'update' && isVersion(details.previousVersion)) updateOnboard((onboard) => (onboard.seen ? {} : { seen: details.previousVersion })).catch(() => {});
  await setup({ fresh: true });
  clearLinkPreviews().catch(() => {}); // (the previews open were the old version's: their pages close with its scripts)
  clearResponsiveViews(); // (and the Responsive views pages connect again, getting new rules)
  chrome.storage.local.remove('ntpHidden').catch(() => {}); // left by the New Tab page (removed in 6.0.0)
  writeWorkspaceKeys().catch(() => {}); // (what the shortcuts on web pages read of the workspaces: kept apart since 6.25)
  syncSnippetKeys().catch(() => {}); // (and of the snippets: their abbreviations)
  syncPageErrorScripts().catch(() => {}); // (Page errors' scripts, registered again if it collects)
  if (details.reason === 'install') {
    await updateOnboard({ at: Date.now(), flyout: false, tour: false, seen: VERSION }).catch(() => {});
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }).catch(() => []);
    if (tab) offerFlyout(tab);
  }
  await injectPageScripts(await chrome.tabs.query({ url: ['http://*/*', 'https://*/*', 'file://*/*'] }));
});
// Updated by Windowful tabs itself (Settings → Version, or the notice): "Updated to vX" with its notes, in its own window.
chrome.runtime.onInstalled.addListener(async (details) => {
  if (details.reason === 'update' && await afterUpdate().catch(() => false)) openUpdateWindow('whats-new:updated').catch(() => {});
});
if (chrome.runtime.onUpdateAvailable) chrome.runtime.onUpdateAvailable.addListener((details) => { noteStoreUpdate(details).catch(() => {}); });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === UPDATE_ALARM) Promise.resolve(currentPreferences()).then((preferences) => (preferences.updateDaily ? checkForUpdate() : null)).then(refreshUpdateWaiting).catch(() => {});
});
// The switcher in its own window, showing `show` (the updater: Settings → Version, its progress, "Updated to vX"): a
// folder can only be chosen there (a page's frame may not ask), and it is what opens after the reload.
async function openUpdateWindow(show) {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }).catch(() => []);
  if (!tab) return false;
  const windowRead = chrome.windows.get(tab.windowId).catch(() => ({}));
  await openPopupWindow(windowRead, await storeLaunch({ sourceTab: tab.id, window: tab.windowId, direction: 0, via: 'icon', hold: false, state: stateOf(await windowRead), mode: 'window', show }));
  return true;
}

const mediaResync = new Map(); // tabId -> Promise<whether it had media>: tabs to ask again once they finish loading

// What every tab with media really plays now, asked of its frames (media-hook.js: state). Reports can be
// lost: an embedded player's frame removed (its last message goes with it), a crashed or unloaded tab. The
// answers replace what was known. A tab that can't run scripts any more (closed, crashed, unloaded) has
// nothing; one that doesn't answer in time (frozen in the background) keeps what was known.
const CHECK_MILLISECONDS = 600;
async function checkMedia() {
  const stored = await getMedia().catch(() => ({}));
  await Promise.all(Object.keys(stored).map(async (id) => {
    const tabId = Number(id);
    let results;
    try {
      results = await Promise.race([
        chrome.scripting.executeScript({ target: { tabId, allFrames: true }, world: 'MAIN', func: pageMediaState }),
        new Promise((resolve) => setTimeout(() => resolve(null), CHECK_MILLISECONDS)),
      ]);
    } catch { results = []; }
    if (!results) return;
    const states = {};
    for (const frameResult of results) {
      const mediaState = frameResult && typeof frameResult.result === 'string' ? parseMedia(frameResult.result) : null;
      if (mediaState && mediaState.media && Number.isInteger(frameResult.frameId)) states[frameResult.frameId] = mediaState;
    }
    await replaceMedia(tabId, states).catch(() => {});
  }));
}
// Runs in the page (its main world): what this frame's media-hook.js says it plays, or null without one.
function pageMediaState() {
  const mediaHook = window[Symbol.for('tabazing.media')];
  try { return mediaHook && typeof mediaHook.state === 'function' ? mediaHook.state() : null; } catch { return null; }
}
// Ask every media-hook.js in a tab to say again what it plays: the event its sync listens for (see
// media-hook.js: sync), which also tells media-relay.js to pass the answer on even when it is the same text
// as the last one it sent (the background has just forgotten it).
function resyncMedia(tabId) {
  chrome.scripting.executeScript({
    target: { tabId, allFrames: true }, world: 'MAIN',
    func: () => { document.dispatchEvent(new CustomEvent('tabazing:media-sync')); },
  }).catch(() => {});
}

// Tabs that were open before install/reload (or before site access was allowed) don't have the content
// scripts yet: put them in. Each guards itself, so injecting twice is harmless. The media relay goes in before
// the media hook, so it is listening when the hook says what the page already plays.
function injectPageScripts(tabs) {
  return Promise.allSettled(tabs.map(async (tab) => {
    const target = { tabId: tab.id, allFrames: true };
    await chrome.scripting.executeScript({ target, files: ['hotkey.js'] }).catch(() => {});
    await chrome.scripting.executeScript({ target, files: ['utils/link-preview.js', 'link-preview.js'] }).catch(() => {});
    await chrome.scripting.executeScript({ target, files: ['media-relay.js'] }).catch(() => {});
    await chrome.scripting.executeScript({ target, files: ['media-hook.js'], world: 'MAIN' }).catch(() => {});
    await chrome.scripting.executeScript({ target, files: ['snippets.js'] }).catch(() => {});
    if (INJECTABLE.test(tab.url || '')) await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['highlight-hook.js'] }).catch(() => {});
    await paintHighlights(tab).catch(() => {}); // (a page with highlights: drawn)
  }));
}

// ------------------------------------------------------------ opening the switcher
let opening = null;   // { t, extra, palette, stay } while a switcher is loading (dedupes rapid presses, keeps them for READY)
let watchdog = null;  // { token, timer } for an overlay that hasn't reported READY yet
let overlayOpen = null; // { tabId, win, ctx } of the last overlay opened (MESSAGE.FALLBACK reopens it as a popup)
let lastTrigger = 0;
// Less than `ms` ago. A time after now (the system clock was set back since) counts as long ago, or one
// press too soon would block every press until the clock caught up again.
const within = (age, milliseconds) => age >= 0 && age < milliseconds;

// `hold`: opened by Alt+Q / Alt+W, which work like Alt+Tab (letting go of Alt switches to the selected
// tab). Alt+E, the toolbar icon and the rest open it to stay. dir 0 (Alt+E) moves nothing.
// `palette`: Alt+R, straight into the command palette (dir 0, never held).
// `query`: what the search box starts with (a shortcut on web pages: Alt+Shift+F, "site:" and the page's site).
// `show`: what it shows at once, one of LAUNCH_SHOWS ('whats-new', 'settings', 'duplicates', 'save-window': the toolbar
// button's menu; 'workspace:<id>': a page's menu made it; 'jump': the jump letters, Alt+Shift+J on a page).
function trigger(direction, tab, via = 'key', hold = false, palette = false, query = '', show = '') {
  // Both Chrome's shortcut and the in-page listener may see the same press;
  // this also rate-limits a misbehaving sender. A last press "in the future" (the clock was set back) is long ago.
  if (within(Date.now() - lastTrigger, 120)) return;
  lastTrigger = Date.now();
  openSwitcher(direction, tab, via, hold, palette, false, query, show).catch((error) => console.warn('[Windowful tabs] could not open the switcher:', error && error.message));
}

// Opening is one straight run when the worker is warm: nothing is awaited between the key and the calls that show
// the switcher. The launch is stored and told to the tab's prepared frame straight (MESSAGE.LAUNCH: it shows itself
// without waiting for its page), and the page is told to put the frame on screen, all at once.
// `resume`: opened again after stepping aside to take screenshots (the switcher left a note of what it showed).
async function openSwitcher(direction, fromTab, via = 'key', hold = false, palette = false, resume = false, query = '', show = '') {
  // 1. Already open anywhere? Just move its selection (or show its palette, or what `show` names). Asked only while
  //    one may be: every launch is known here, and so is every close (MESSAGE.CLOSED).
  // `palette` is only added when set, so every other message and launch stays exactly as it was.
  const paletteOption = palette ? { palette: true } : query ? { query } : show ? { show } : {};
  if (switcherMayBeOpen) {
    const launchBefore = lastLaunch;
    const cycle = { type: MESSAGE.CYCLE, direction, hold, ...paletteOption };
    const answers = await Promise.all([chrome.runtime.sendMessage(cycle).catch(() => null), askBridged(cycle)]); // (no switcher open: none answers)
    if (answers.some((response) => response && response.ok)) return;
    if (lastLaunch === launchBefore) switcherMayBeOpen = false; // (none was launched while this was asked)
  }

  // 2. Still loading from a press a moment ago? Queue the move for it, and an Alt+R (palette) or Alt+E
  //    (stay open), which move nothing, or what to show: READY hands them all over.
  if (opening && within(Date.now() - opening.t, LIMITS.OPENING_LOCK_MILLISECONDS)) {
    opening.extra += direction;
    if (palette) opening.palette = true;
    else if (direction === 0) opening.stay = true;
    if (show) opening.show = show;
    return;
  }
  opening = { t: Date.now(), extra: 0, palette: false, stay: false };
  chrome.storage.session.set({ [KEY.LAST_OPEN]: Date.now() }).catch(() => {});

  let tab = fromTab;
  if (!tab || !tab.active) [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab) { opening = null; return; }

  // 3. Refresh the current tab's screenshot, alongside opening. Usually it is already taken, or under way: started
  //    as Alt went down (grabOnAlt). Over a page, the switcher stays unseen until it is taken (MESSAGE.SHOT), and no
  //    longer than SHOT_WAIT_MILLISECONDS after it was started: one that comes later is thrown away, so the
  //    screenshot can never picture the switcher. On a computer too busy to take one that quickly (grabAffordable)
  //    none is started: the switcher shows at once, and the page keeps the preview it has. Shrinking and saving it
  //    run while the switcher opens, which shows it once saved (storage.onChanged in switcher.js).
  cancelCapture(tab.windowId);
  const windowRead = chrome.windows.get(tab.windowId).catch(() => ({}));
  windowRead.then((browserWindow) => { openedIn = Number.isInteger(browserWindow.id) ? { id: browserWindow.id, state: stateOf(browserWindow) } : null; });
  const preferences = preferencesKnown || await readPreferences();
  const inPage = INJECTABLE.test(tab.url || '') && !preferences.ownWindow; // Settings: "always in its own window"
  const grab = preferences.lite || previewFresh(tab.url, LIMITS.PREVIEW_FRESH_MILLISECONDS) ? null
    : currentGrab(tab.windowId, tab.id) || (!inPage || grabAffordable() ? startGrab(tab, windowRead) : null);
  // The window's state (for putting it back after Alt+Esc: restoreWindow): as it was at the last open here, or
  // asked for now; when the switcher closes, what the browser answers to this open is what counts (openedIn).
  const launchContext = {
    sourceTab: tab.id, window: tab.windowId, direction, via, hold,
    state: openedStates.get(tab.windowId) || stateOf(await windowRead), ...paletteOption, ...(resume ? { resume: true } : {}),
  };
  windowRead.then((browserWindow) => { if (Number.isInteger(browserWindow.id)) openedStates.set(browserWindow.id, stateOf(browserWindow)); });

  // 4. Show it inside the page; fall back to a popup window where extensions can't inject (chrome://, Chrome's
  //    own New Tab, Web Store), where the overlay fails, or where the page is frozen (too busy to run the
  //    overlay's code within PAGE_FROZEN_MILLISECONDS: it couldn't show it anyway). The overlay's launch is then
  //    called off (MESSAGE.CANCEL, and the popup's launch replaces it), so an overlay the page runs late stays hidden.
  if (inPage) {
    const token = crypto.randomUUID();
    // The switcher waits for a screenshot that is still being taken, until `shotBy`; one that has taken too long
    // already is not waited for, nor kept.
    const shotBy = grab && !grab.settled ? grab.at + LIMITS.SHOT_WAIT_MILLISECONDS : 0;
    const waits = shotBy > Date.now();
    if (grab && !grab.settled && !waits) grab.late = true;
    try {
      const context = { ...launchContext, mode: 'overlay', ...(waits ? { shot: true, shotBy } : {}) };
      const stored = Promise.all([storeLaunch(context, token), setOverlayTab(tab.id)]);
      stored.catch(() => {}); // awaited below; this only keeps an early failure from counting as unhandled
      tellSwitcher({ type: MESSAGE.LAUNCH, tabId: tab.id, launch: token, context, ...(mruKnown ? { mru: mruKnown } : {}) }); // (no prepared frame: no one takes it)
      armWatchdog(token, tab.id, windowRead, launchContext); // before injecting: READY can arrive very quickly
      overlayOpen = { tabId: tab.id, window: windowRead, context: launchContext };
      const shown = injectInto(tab.id, token, hold, waits);
      if (waits) {
        const timer = setTimeout(() => { grab.late = true; tellSwitcher({ type: MESSAGE.SHOT, launch: token }); }, shotBy - Date.now());
        grab.done.then(() => {
          if (grab.late) return;
          clearTimeout(timer);
          if (Date.now() > shotBy) grab.late = true; // (by the clock too: a busy worker can get here before its own timer)
          tellSwitcher({ type: MESSAGE.SHOT, launch: token });
          keepGrab(tab.windowId, grab);
        });
      } else if (grab && grab.settled) keepGrab(tab.windowId, grab); // taken before anything covered the page
      await Promise.race([
        Promise.all([stored, shown]),
        new Promise((resolve, reject) => setTimeout(() => reject(new Error('page frozen')), LIMITS.PAGE_FROZEN_MILLISECONDS)),
      ]);
      if (hold) altLetGo(tab.id).then((letGo) => { if (letGo) tellAltLetGo(tab.id, token); });
      return;
    } catch {
      disarmWatchdog();
      overlayOpen = null;
      tellSwitcher({ type: MESSAGE.CANCEL, launch: token });
      dropOverlay(tab.id); // (a frozen page runs it when it can, right after the launch it was sent)
      await clearOverlayTab();
    }
  }
  // A quick tap is over by the time the window opens, which never hears that key-up: it is told.
  const released = hold && (await altLetGo(tab.id));
  await openPopupWindow(windowRead, await storeLaunch({ ...launchContext, mode: 'window', ...(released ? { released: true } : {}) }));
}

// Every launch goes through here: the last one's token names the switcher that may be open (MESSAGE.CLOSED).
let switcherMayBeOpen = true; // false once it is known that none is (a worker that has just started can't know)
let lastLaunch = null;
function storeLaunch(launchContext, token = crypto.randomUUID()) {
  lastLaunch = token;
  switcherMayBeOpen = true;
  return createLaunch(launchContext, token);
}
// To the switcher, straight: an extension page hears a broadcast; Firefox's switcher framed in a page is told through
// its port (utils/api-bridge.js).
function tellSwitcher(message) {
  chrome.runtime.sendMessage(message).catch(() => {});
  askBridged(message).catch(() => {});
}
// The state of the window the switcher opens in: the browser's answer at this open (openedIn), and at the last open
// in each window (openedStates: what a launch says without waiting for the answer).
const stateOf = (browserWindow) => (WINDOW_STATES.includes(browserWindow && browserWindow.state) ? browserWindow.state : 'normal');
const openedStates = new Map(); // windowId -> state
let openedIn = null; // { id, state }

// The page's screenshot, taken as Alt goes down: every shortcut starts with it, and the page hears it before the
// letter, so by the time Alt+Q / W / E / R reaches here the screenshot is (nearly) taken, and opening hardly waits
// for it. Not while Windowful tabs is opening or over the page (it would picture it), nor when the last one is fresh, nor
// on a computer too busy to take one quickly (opening would not wait for it: grabAffordable).
const grabs = new Map(); // windowId -> { tabId, at, late, settled, shot, done } of the screenshot taken or being taken in that window
// The one of `tabId`: still under way for less than GRAB_STALE_MILLISECONDS (a longer one is given up on), or taken
// and not yet kept.
const currentGrab = (windowId, tabId) => {
  const grab = grabs.get(windowId);
  return grab && grab.tabId === tabId && (grab.shot || within(Date.now() - grab.at, LIMITS.GRAB_STALE_MILLISECONDS)) ? grab : null;
};
// `windowRead`: chrome.windows.get of the tab's window, under way (the browser is asked for the screenshot at once).
function startGrab(tab, windowRead) {
  const grab = { tabId: tab.id, at: Date.now(), late: false, settled: false, shot: null };
  const taking = grabForOpen(tab, windowRead);
  if (!taking) grab.settled = true; // none to take (the rate limit, one of Windowful tabs' own pages): nothing to wait for
  grab.done = Promise.resolve(taking).catch(() => null).then((shot) => { grab.shot = shot; grab.settled = true; });
  grabs.set(tab.windowId, grab);
  // Shrinking and saving it holds this worker up, and a shortcut waits behind it: so not while one may be coming.
  // A switcher that opens over the page keeps it once it no longer waits for it; otherwise it is kept a moment later.
  grab.done.then(() => setTimeout(() => keepGrab(tab.windowId, grab), LIMITS.GRAB_STALE_MILLISECONDS));
  return grab;
}
// Saved once, unless it was `late`: the switcher may have shown before it was taken (opening stopped waiting for
// it), and it could picture it.
function keepGrab(windowId, grab) {
  if (grabs.get(windowId) === grab) grabs.delete(windowId);
  const { shot } = grab;
  grab.shot = null;
  if (shot && !grab.late) storeShot(shot.tab, shot.dataUrl).catch(() => {});
}
async function grabOnAlt(tab) {
  const busy = () => opening || currentGrab(tab.windowId, tab.id);
  if (busy() || !tab.active || tab.incognito || !grabAffordable() || previewFresh(tab.url, LIMITS.PREVIEW_FRESH_MILLISECONDS)) return;
  const windowRead = chrome.windows.get(tab.windowId).catch(() => null);
  const [preferences, covered] = await Promise.all([preferencesKnown || readPreferences(), isOverlayTab(tab.id).catch(() => true)]);
  if (!preferences.lite && !covered && !busy() && grabAffordable()) startGrab(tab, windowRead); // (asked again: a worker that has just started knows by now)
}

// Some pages block the overlay's scripts (e.g. a "Content-Security-Policy:
// sandbox" header) or never render it. If the switcher hasn't said READY in
// time, remove the overlay and use the popup window instead.
// Put the overlay into the page right away: injectImmediately, so a page that is still loading (just
// switched to, or being reloaded after Chrome unloaded it) doesn't make it wait for the whole page.
// `shotPending`: the page's screenshot is being taken: the frame goes on screen only once the switcher says it
// shows itself (it waits for the screenshot: MESSAGE.SHOT), not at once.
function injectInto(tabId, token, hold, shotPending = false) {
  return chrome.scripting.executeScript({
    target: { tabId },
    func: overlayHost,
    args: [SWITCHER_URL, EXTENSION_REAL_ORIGIN, FRAME_MESSAGE, 'launch', token, hold, LIMITS.STANDBY_DROP_MILLISECONDS, translate('overlayLabel'), shotPending],
    injectImmediately: true,
  });
}

// Alt+Q / Alt+W: had the page already seen Alt let go, in any of its frames (the focus may be in an embedded one,
// whose key-up the overlay never hears)? The frame that saw Alt last tells; false when that can't be known in time.
// Still down there: asked again a few times, a moment apart (that frame may not have had the key-up yet; by the time
// it is asked last the overlay has the focus, and hears a key-up itself).
async function altLetGo(tabId, tries = 4) {
  const latest = await Promise.race([
    chrome.scripting.executeScript({
      target: { tabId, allFrames: true }, injectImmediately: true,
      func: () => { const hotkey = window.__tabazingHotkey; return hotkey && typeof hotkey.altSeen === 'function' ? hotkey.altSeen() : null; },
    }).catch(() => []),
    new Promise((resolve) => setTimeout(() => resolve([]), 100)),
  ]).then((results) => (results || []).map((result) => result && result.result).filter((seen) => seen && Number.isFinite(seen.at) && seen.at > 0).sort((first, second) => second.at - first.at)[0]);
  if (latest && latest.state === 'up') return true;
  if (!latest || latest.state !== 'down' || tries <= 1) return false;
  await new Promise((resolve) => setTimeout(resolve, 60));
  return altLetGo(tabId, tries - 1);
}
// ...then the overlay launched with `token` is told, as if its page had seen it.
function tellAltLetGo(tabId, token) {
  return chrome.scripting.executeScript({
    target: { tabId },
    func: overlayHost,
    args: [SWITCHER_URL, EXTENSION_REAL_ORIGIN, FRAME_MESSAGE, 'released', token, false, LIMITS.STANDBY_DROP_MILLISECONDS],
    injectImmediately: true,
  }).catch(() => {});
}

// Take a failed overlay away from the page it was injected into.
function dropOverlay(tabId) {
  return chrome.scripting.executeScript({ target: { tabId }, func: removeOverlay, injectImmediately: true }).catch(() => {});
}

// Keep a prepared switcher (invisible, inert) in the tab being looked at, so opening is instant: done when
// a tab is shown, when its page starts or finishes loading, and at start-up. Nothing happens in a page that
// already has one, or where Chrome lets no extension in (those open the popup window).
const standbyTimers = new Map(); // tabId -> timeout (bursts of tab events become one)
function prepareSwitcher(tab, delay = 0) {
  if (!tab || !tab.active || !INJECTABLE.test(tab.url || '')) return;
  clearTimeout(standbyTimers.get(tab.id));
  standbyTimers.set(tab.id, setTimeout(async () => {
    standbyTimers.delete(tab.id);
    // Its standby token lets the frame read and draw the tabs ahead (invisible): opening then only shows it.
    const token = await createStandby(tab.id, tab.windowId).catch(() => null);
    chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: overlayHost,
      args: [SWITCHER_URL, EXTENSION_REAL_ORIGIN, FRAME_MESSAGE, 'standby', token, false, LIMITS.STANDBY_DROP_MILLISECONDS, translate('overlayLabel')],
      injectImmediately: true,
    }).catch(() => {});
  }, delay));
}
const prepareActiveTabs = () => chrome.tabs.query({ active: true, windowType: 'normal' }).then((tabs) => tabs.forEach((tab) => prepareSwitcher(tab))).catch(() => {});

// Chrome stops an idle extension worker after about 30 s, and the next shortcut then has to start it
// (and load its code) first. Any extension call resets that timer, so a cheap one now and then keeps it
// ready, the same as it is while you use it.
setInterval(() => { chrome.runtime.getPlatformInfo().catch(() => {}); }, 20 * 1000);
prepareActiveTabs();

// ---------------------------------------------------------------- snoozed tabs
// Reopen the tabs whose time has come, in the window they were snoozed from (or the last one used),
// in the background. Also at every worker start, for any that came due while Chrome was closed.
// Taken from the list one at a time, so a worker stopped halfway loses none it hadn't got to; one that can't
// be opened anywhere goes back into the list, for the next alarm (each is tried once per run).
async function wakeSnoozed() {
  const now = Date.now();
  const failed = [];
  for (;;) {
    const [x] = await takeDueSnoozed(now, { max: 1, skip: failed }).catch(() => []);
    if (!x) return;
    if (await wakeOne(x)) continue;
    failed.push(x.id);
    await putBackSnoozed(x).catch(() => {});
  }
}
const lastNormalWindow = () => chrome.windows.getLastFocused({ windowTypes: ['normal'] }).then((foundWindow) => (foundWindow && Number.isInteger(foundWindow.id) ? foundWindow.id : null)).catch(() => null);
// Open one snoozed tab: in its window, else the last one used, else a new window. Resolves to whether it opened.
async function wakeOne(x) {
  let windowId = x.windowId;
  if (windowId !== null) { try { await chrome.windows.get(windowId); } catch { windowId = null; } }
  if (windowId === null) windowId = await lastNormalWindow();
  // Reopened unannounced: noted so the switcher can say which tabs are back (until they are looked at).
  const inWindow = async (id) => {
    const tab = await chrome.tabs.create({ url: x.url, windowId: id, active: false, pinned: x.pinned });
    await markWoken(tab.id).catch(() => {});
    if (x.group && !x.pinned) await putInGroup([tab.id], x.group, id).catch(() => {}); // back in its group
  };
  if (Number.isInteger(windowId)) {
    try { await inWindow(windowId); return true; } catch {}
    // The window closed in between (or refused the tab): another one, if there is one.
    const other = await lastNormalWindow();
    if (Number.isInteger(other) && other !== windowId) { try { await inWindow(other); return true; } catch {} }
  }
  try {
    const createdWindow = await chrome.windows.create({ url: x.url });
    await markWoken(((createdWindow && createdWindow.tabs) || [])[0]?.id).catch(() => {});
    return true;
  } catch { return false; }
}
chrome.alarms.onAlarm.addListener((alarm) => { if (alarm.name === SNOOZE_ALARM) wakeSnoozed(); else if (alarm.name === TIDY_ALARM) tidyTabs().catch(() => {}); });

// ---------------------------------------------------------------- tabs that changed, tidying, no twice-open pages
const loadedAt = new Map();  // tabId -> when its page last finished loading (a change right after is the page settling)
const createdAt = new Map(); // tabId -> when it was opened (is its first page open already? a copy this young isn't the open one)
const firstPageSeen = new Set(); // tabs whose first page was checked
const pagePath = (url) => { try { const parsed = new URL(url); return parsed.origin + parsed.pathname; } catch { return String(url || ''); } };
const changedMarked = new Set(); // tabs this worker marked already: a title that ticks every second writes once
async function noteChanged(tabId) {
  const preferences = preferencesKnown || await readPreferences();
  if (preferences.markUpdated === false || changedMarked.has(tabId)) return;
  changedMarked.add(tabId);
  await markChanged(tabId);
}
// A tab that opened in the background (a link opened in a new tab, one an app or another extension opened behind) and that
// nobody has looked at yet: "New" on its card until it is (Settings -> Cards). Not the tabs the browser puts back as it
// starts, nor a tab coming back whose page a tab closed on a moment ago (an Undo, a window reopened): those were seen.
async function noteUnseen(tab) {
  if (tab.active || tab.incognito || !Number.isInteger(tab.id) || ownPage(tab.pendingUrl || tab.url)) return;
  const openedAt = Date.now();
  const [preferences, bootStorage] = await Promise.all([preferencesKnown || readPreferences(), chrome.storage.session.get(KEY.BOOT_AT)]);
  if (preferences.markUnseen === false || openedAt - (bootStorage[KEY.BOOT_AT] || 0) < LIMITS.BROWSER_START_MILLISECONDS) return;
  const page = normalizeUrl(tab.pendingUrl || tab.url);
  if (page && (await getClosedLog().catch(() => [])).some((closed) => openedAt - closed.closedAt < LIMITS.REOPENED_MILLISECONDS && normalizeUrl(closed.url) === page)) return;
  const now = await chrome.tabs.get(tab.id).catch(() => null);
  if (now && !now.active) await markUnseen(tab.id, openedAt); // (looked at meanwhile, or closed: nothing to mark)
}
// Settings -> Put tabs to sleep / Archive tabs not used for a while: an alarm every quarter of an hour while either is on.
async function syncTidyAlarm(preferences) {
  const wanted = preferences.autoSleep > 0 || preferences.autoArchive > 0;
  const alarm = await chrome.alarms.get(TIDY_ALARM).catch(() => null);
  if (wanted && !alarm) chrome.alarms.create(TIDY_ALARM, { periodInMinutes: LIMITS.TIDY_EVERY_MINUTES });
  else if (!wanted && alarm) chrome.alarms.clear(TIDY_ALARM);
}
readPreferences().then(syncTidyAlarm).catch(() => {});
// Tabs not used for long (not the one shown, nor pinned, playing, in a tab group, starred or with a note): into the
// archive after the days Settings says (they stay searchable there, with their previews), else to sleep after its
// time. The switcher says how many were archived the next time it opens (KEY.TIDIED).
// Time away (the computer asleep, the browser closed: a run that came much later than the last one) is not time a tab went
// unused: those stretches are kept (KEY.TIDY_CLOCK, a month of them) and taken off a tab's time since it was last used, so
// coming back after a week archives nothing for that week.
async function awayClock(now) {
  const stored = (await chrome.storage.local.get(KEY.TIDY_CLOCK))[KEY.TIDY_CLOCK] || {};
  const last = Number.isFinite(stored.last) ? stored.last : 0;
  let away = Array.isArray(stored.away) ? stored.away.filter((x) => Array.isArray(x) && x.length === 2 && x.every(Number.isFinite) && now - x[1] < 31 * 864e5) : [];
  if (last && now - last > 3 * LIMITS.TIDY_EVERY_MINUTES * 60000) away = [...away, [last, now]].slice(-30);
  await chrome.storage.local.set({ [KEY.TIDY_CLOCK]: { last: now, away } });
  return away;
}
async function tidyTabs(now = Date.now()) {
  const preferences = preferencesKnown || await readPreferences();
  if (!(preferences.autoSleep > 0) && !(preferences.autoArchive > 0)) return;
  const [tabs, stars, notes, away] = await Promise.all([chrome.tabs.query({ windowType: 'normal' }), getStars().catch(() => ({})), getNotes().catch(() => ({})), awayClock(now)]);
  const unusedFor = (tab) => now - tab.lastAccessed - away.reduce((sum, [from, to]) => sum + Math.max(0, Math.min(to, now) - Math.max(from, tab.lastAccessed)), 0);
  const unused = (tab, minutes) => minutes > 0 && !tab.active && !tab.pinned && !tab.audible && !tab.incognito && tab.lastAccessed > 0 && unusedFor(tab) >= minutes * 60000 && !ownPage(tab.url);
  const archived = new Set();
  if (preferences.autoArchive > 0 && chrome.bookmarks) {
    const kept = (tab) => tab.groupId >= 0 || !!stars[normalizeUrl(tab.url)] || !!notes[normalizeUrl(tab.url)] || !isWorthReopening(tab.url);
    const old = tabs.filter((tab) => unused(tab, preferences.autoArchive * 1440) && !kept(tab));
    if (old.length) {
      const added = await addArchived(old.map((tab) => ({ url: tab.url, title: tab.title || '' })));
      await chrome.tabs.remove(old.map((tab) => tab.id)).catch(() => {});
      old.forEach((tab) => archived.add(tab.id));
      const before = (await chrome.storage.session.get(KEY.TIDIED))[KEY.TIDIED];
      await chrome.storage.session.set({ [KEY.TIDIED]: { count: added.length + (before && before.count > 0 ? before.count : 0), days: preferences.autoArchive, t: now } });
    }
  }
  if (preferences.autoSleep > 0) for (const tab of tabs) if (!archived.has(tab.id) && !tab.discarded && unused(tab, preferences.autoSleep)) await chrome.tabs.discard(tab.id).catch(() => {});
}
// A new tab whose first page is open in another tab already (a link from mail or chat, opened again): that tab is shown
// instead, and the new one closes (Settings -> Switch to the open tab instead; off unless chosen). Not a copy made on
// purpose (Duplicate: the tab it came from shows the same page), nor while the browser is starting (restoring its tabs).
// The same page is the same address, its "#…" too (a mail's link in Gmail, a section, a hash-routed app's view are other
// pages); only a trailing slash may differ. Not while the switcher is open (an Undo there reopens tabs on purpose), nor a
// copy that is itself just opened (two links opened together would close each other).
const samePage = (first, second) => !!first && !!second && first.replace(/\/$/, '') === second.replace(/\/$/, '');
async function switchToOpenCopy(tab) {
  const preferences = preferencesKnown || await readPreferences();
  if (!preferences.noDuplicates || !tab.active || tab.incognito || !INJECTABLE.test(tab.url || '') || (switcherMayBeOpen && lastLaunch !== null)) return; // (opened behind: you stay where you are; one this worker opened may be open)
  const bootAt = (await chrome.storage.session.get(KEY.BOOT_AT))[KEY.BOOT_AT] || 0;
  if (Date.now() - bootAt < LIMITS.BROWSER_START_MILLISECONDS) return;
  const tabs = await chrome.tabs.query({ windowType: 'normal' });
  const opener = Number.isInteger(tab.openerTabId) ? tabs.find((other) => other.id === tab.openerTabId) : null;
  if (opener && samePage(opener.url, tab.url)) return;
  const young = (other) => Date.now() - (createdAt.get(other.id) || 0) < LIMITS.DUPLICATE_NEW_TAB_MILLISECONDS;
  const copy = tabs.find((other) => other.id !== tab.id && !other.incognito && !young(other) && samePage(other.url || other.pendingUrl, tab.url));
  if (!copy) return;
  await chrome.tabs.update(copy.id, { active: true });
  await chrome.windows.update(copy.windowId, { focused: true }).catch(() => {});
  await chrome.tabs.remove(tab.id).catch(() => {});
  await loadLang();
  pageToast(copy.id, translate('pageToastAlreadyOpen'));
}
// A short message at the bottom of a page (a shortcut on web pages did its job, the open tab was shown instead): its
// top frame shows it (hotkey.js). Nothing where Chrome lets no extension in.
function pageToast(tabId, text) {
  return chrome.tabs.sendMessage(tabId, { type: MESSAGE.PAGE_TOAST, text, ...pageDirection() }, { frameId: 0 }).catch(() => {});
}
// ...on a tab that has only just opened: its page may not have its listener yet (hotkey.js comes as it starts loading), so
// it is asked again a moment later, a few times.
const TOAST_TRIES = 12, TOAST_RETRY_MILLISECONDS = 500;
async function pageToastSoon(tabId, text) {
  for (let tries = 1; ; tries++) {
    try { await chrome.tabs.sendMessage(tabId, { type: MESSAGE.PAGE_TOAST, text, ...pageDirection() }, { frameId: 0 }); return; } catch (error) {
      if (tries >= TOAST_TRIES || !/receiving end does not exist/i.test(String(error && error.message))) return; // (not a page that is still starting)
    }
    await new Promise((resolve) => setTimeout(resolve, TOAST_RETRY_MILLISECONDS));
  }
}

// ---------------------------------------------------------------- picture in picture (Chrome)
// A tab's video in a window of its own (utils/picture-in-picture.js), from the right-click menu on a video and from the
// shortcut (which has no key until you give it one). Chrome opens it only inside the click or key press: the page's
// script is started at once, in the listener. What went wrong is said on the page.
function pictureInPictureProblem(result) {
  switch (result) {
    case 'none': return translate('pictureInPictureNoVideo');
    case 'not-ready': return translate('pictureInPictureNotReady');
    case 'blocked': return translate('pictureInPictureBlocked');
    case 'denied': return translate('pictureInPictureDenied');
    case 'failed': return translate('pictureInPictureFailed');
    default: return '';
  }
}
async function sayPictureInPicture(tabId, result) {
  if (!PICTURE_IN_PICTURE_DONE.includes(result)) { await loadLang(); pageToast(tabId, pictureInPictureProblem(result)); }
  return result;
}
// The video right-clicked (in its own frame).
function pictureInPictureFromMenu(info, tab) {
  if (IS_FIREFOX || !tab || !Number.isInteger(tab.id) || tab.id < 0) return Promise.resolve(null);
  const frameId = Number.isInteger(info.frameId) && info.frameId >= 0 ? info.frameId : 0;
  return pictureInPicture(tab.id, 'toggle', { frameId, srcUrl: typeof info.srcUrl === 'string' ? info.srcUrl : '' }).then((result) => sayPictureInPicture(tab.id, result));
}
// The shortcut: the best video of the tab shown in or out of picture in picture; with no video there, the window open
// (another tab's) closes.
function pictureInPictureShortcut(tab) {
  if (IS_FIREFOX || !tab || !Number.isInteger(tab.id) || tab.id < 0) return Promise.resolve(null);
  return pictureInPicture(tab.id, 'toggle', { topFirst: true }).then(async (result) => {
    if (result === 'none' || result === 'blocked') {
      const floating = await pictureInPictureFrame();
      if (floating && floating.tabId !== tab.id) return pictureInPicture(floating.tabId, 'exit', { frameId: floating.frameId });
    }
    return sayPictureInPicture(tab.id, result);
  });
}
// The frame whose video is in picture in picture ({ tabId, frameId }), or null.
async function pictureInPictureFrame() {
  for (const [tabId, frames] of Object.entries(await getMedia())) {
    for (const [frameId, state] of Object.entries(frames)) if (state.pictureInPicture) return { tabId: Number(tabId), frameId: Number(frameId) };
  }
  return null;
}
// Back on the tab whose video the switcher put in picture in picture as you left it: its window closes (Settings ->
// Behaviour; one you opened yourself stays).
async function closePictureInPictureOnReturn(tabId) {
  if (IS_FIREFOX) return null;
  const frames = (await getMedia())[tabId];
  const frameId = frames ? Object.keys(frames).find((frame) => frames[frame].pictureInPictureAuto) : undefined;
  if (frameId === undefined || (await currentPreferences()).pictureInPictureCloseOnReturn === false) return null;
  return pictureInPicture(tabId, 'exit', { frameId: Number(frameId), auto: true });
}

// ---------------------------------------------------------------- time on sites (utils/usage.js)
// The time on the active tab of the focused window is counted per site, per day and per hour (the records 'ud:<day>'), as
// the switcher's "Time on sites" shows it. The stretch open now (its site, where its uncounted time begins) is kept in
// storage.session, so a worker started again goes on from it: every event that may change what is on screen (another tab,
// another window, the browser left, the user away: chrome.idle) counts it up to then, and an alarm every minute does too.
// Away (idle) counts nothing, unless the tab plays sound (a video watched) and Settings says that counts; the screen
// locked never does. Then the daily limits and focus mode: a site whose time is up, or one focus mode blocks, shows the
// "Time’s up" page (LIMIT_PAGE, limit.js) instead, which says why and can let it through.
const LIMIT_URL = chrome.runtime.getURL(LIMIT_PAGE);
const USAGE_SITE_MAX = 253;
let usageRun = Promise.resolve();
const usageInTurn = (task) => (usageRun = usageRun.then(task).catch(() => {}));
const usageSoon = () => usageInTurn(syncUsage);
let limitTimer = 0, focusTimer = 0;
const idleSeconds = (preferences) => Math.max(15, (Number(preferences.usageIdle) || 2) * 60);
const readUsageState = async () => (await chrome.storage.session.get(KEY.USAGE_SEGMENT))[KEY.USAGE_SEGMENT] || {};
async function readFocus() {
  const focus = (await chrome.storage.local.get(KEY.FOCUS))[KEY.FOCUS];
  return focus && (focus.phase === 'focus' || focus.phase === 'break') && Number.isFinite(focus.end) ? focus : null;
}
const isWebUrl = (url) => /^https?:\/\//i.test(String(url || ''));
const shownTab = () => chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(([tab]) => tab || null, () => null);
const toastShown = async (text) => { const tab = await shownTab(); if (tab && !tab.incognito) pageToast(tab.id, text); };

// What is being used now: { site, tabId } (the active tab of the focused normal window, a web page; `listened`: the user is
// away, but it plays sound, which counts), or { away } with why not ('idle' with `since`: the user has been away since then).
async function usageTarget(preferences) {
  if (preferences.usageTracking === false) return { away: 'off' };
  const focused = await chrome.windows.getLastFocused({ windowTypes: ['normal'] }).catch(() => null);
  if (!focused || !focused.focused || focused.incognito) return { away: 'elsewhere' };
  const [tab] = await chrome.tabs.query({ active: true, windowId: focused.id }).catch(() => []);
  const site = tab && !tab.incognito ? siteOf(tab.url) : '';
  if (!site) return { away: 'elsewhere' };
  const threshold = idleSeconds(preferences);
  const idle = chrome.idle ? await chrome.idle.queryState(threshold).catch(() => 'active') : 'active';
  if (idle === 'locked') return { away: 'locked' };
  if (idle !== 'idle') return { site, tabId: tab.id };
  if (preferences.usageAudible !== false && tab.audible) return { site, tabId: tab.id, listened: true };
  return { away: 'idle', since: Date.now() - threshold * 1000 };
}

// The days `from`..`to` touches.
const daysOf = (from, to) => [...new Set([usageDayOf(from), ...splitByHour(from, to).map((part) => part.day)])];
// Change the day records of `days`: `apply(records)` changes them (read first; a day without one gets one), then they are
// written, with the list of days kept, past which the oldest go (Settings: usageDays). Resolves to the records.
async function changeDays(days, apply, preferences) {
  const keys = days.map(usageDayKey);
  const stored = await chrome.storage.local.get([KEY.USAGE_DAYS, ...keys]);
  const records = {};
  for (const day of days) if (stored[usageDayKey(day)]) records[day] = stored[usageDayKey(day)];
  apply(records);
  const known = Array.isArray(stored[KEY.USAGE_DAYS]) ? stored[KEY.USAGE_DAYS] : [];
  const list = [...new Set([...known, ...Object.keys(records)])].sort();
  const gone = daysToRemove(list, Number(preferences.usageDays) || 90, usageDayOf(Date.now()));
  const writes = { [KEY.USAGE_DAYS]: list.filter((day) => !gone.includes(day)) };
  for (const day of Object.keys(records)) if (!gone.includes(day)) writes[usageDayKey(day)] = records[day];
  await chrome.storage.local.set(writes);
  if (gone.length) await chrome.storage.local.remove(gone.map(usageDayKey));
  return records;
}

// Count the time up to now, and start what is used now; then its limit, or its block.
async function syncUsage() {
  const now = Date.now();
  const preferences = await currentPreferences();
  const [state, target] = await Promise.all([readUsageState(), usageTarget(preferences)]);
  const open = state.open && typeof state.open.site === 'string' && Number.isFinite(state.open.start) ? state.open : null;
  const cutAt = target.away === 'idle' ? target.since : target.away === 'locked' ? now : Infinity;
  const changes = [];
  let previous = state.previous || null;
  if (open) {
    // (time counted while the user turned out to be away already: taken back; not what was counted for the sound playing)
    if (cutAt < open.start && !open.listened) changes.push({ site: open.site, from: Math.max(cutAt, open.since || open.start), to: open.start, sign: -1 });
    const { from, to } = segmentSpan(open, now, cutAt);
    if (to > from) changes.push({ site: open.site, from, to, sign: 1 });
    previous = { site: open.site, endedAt: to };
  }
  let next = null;
  if (target.site) {
    const visit = isNewVisit(target.site, previous, now);
    next = { site: target.site, tabId: target.tabId, start: now, last: now, since: open && open.site === target.site && !visit ? open.since : now };
    if (target.listened) next.listened = true;
    if (visit) changes.push({ site: target.site, at: now });
  }
  if (changes.length) {
    const days = [...new Set(changes.flatMap((change) => (change.at ? [usageDayOf(change.at)] : daysOf(change.from, change.to))))];
    await changeDays(days, (records) => {
      for (const change of changes) {
        if (change.at) addVisit(records, change.site, change.at);
        else addTime(records, change.site, change.from, change.to, change.sign);
      }
    }, preferences);
  }
  await chrome.storage.session.set({ [KEY.USAGE_SEGMENT]: { ...state, open: next, previous } });
  await watchLimit(target, preferences, now);
}

// Where `site` stands against its daily limit now (limitStatus), or null.
async function limitNow(site, preferences, now = Date.now()) {
  if (!site || !preferences.usageLimits || !Object.keys(preferences.usageLimits).length) return null;
  const today = usageDayOf(now);
  const stored = await chrome.storage.local.get([usageDayKey(today), KEY.USAGE_LIMIT_DAY]);
  return limitStatus(site, { limits: preferences.usageLimits, record: stored[usageDayKey(today)], limitDay: limitDayOf(stored[KEY.USAGE_LIMIT_DAY], today), weekday: new Date(now).getDay() });
}
// Why `site` can't be shown now: { reason: 'focus' | 'limit', rule }, or null.
async function blockOf(site, preferences, now = Date.now()) {
  if (!site) return null;
  const focusSites = preferences.focusSites || [];
  if (isFocusing(await readFocus(), now) && matchingRule(site, focusSites)) return { reason: 'focus', rule: matchingRule(site, focusSites) };
  const status = await limitNow(site, preferences, now);
  return status && status.left <= 0 ? { reason: 'limit', rule: status.rule } : null;
}
// Every tab of `rule`'s sites to the "Time’s up" page (it says why: `reason`, and goes back to its address once let through).
async function blockTabs(reason, rule) {
  const tabs = await chrome.tabs.query({}).catch(() => []);
  for (const tab of tabs) {
    if (tab.incognito || !ruleMatches(siteOf(tab.url), rule)) continue;
    const url = LIMIT_URL + '?' + new URLSearchParams({ reason, site: rule, url: tab.url });
    await chrome.tabs.update(tab.id, { url }).catch(() => {});
  }
}
// The tabs on the "Time’s up" page that may go back now (more time, the limit ignored or changed, focus over, a new day).
async function releaseTabs() {
  const tabs = (await chrome.tabs.query({}).catch(() => [])).filter((tab) => String(tab.url || '').startsWith(LIMIT_URL + '?'));
  if (!tabs.length) return;
  const preferences = await currentPreferences();
  for (const tab of tabs) {
    const url = new URL(tab.url).searchParams.get('url') || '';
    if (isWebUrl(url) && !(await blockOf(siteOf(url), preferences))) await chrome.tabs.update(tab.id, { url }).catch(() => {});
  }
}
// The site used now: blocked at once when it may not be shown; else its limit watched: a warning a minute before it is
// reached (once a day), then the block, right then (a timer while this worker runs, an alarm should it sleep).
async function watchLimit(target, preferences, now) {
  clearTimeout(limitTimer);
  const block = target.site ? await blockOf(target.site, preferences, now) : null;
  if (block) return blockTabs(block.reason, block.rule);
  const status = target.site ? await limitNow(target.site, preferences, now) : null;
  if (!status) return chrome.alarms.clear(USAGE_LIMIT_ALARM).catch(() => {});
  const today = usageDayOf(now), state = await readUsageState();
  const warned = state.warned && state.warned.day === today ? state.warned.rules : [];
  if (status.left <= WARNING_MILLISECONDS && !warned.includes(status.rule)) {
    await chrome.storage.session.set({ [KEY.USAGE_SEGMENT]: { ...state, warned: { day: today, rules: [...warned, status.rule] } } });
    await loadLang();
    pageToast(target.tabId, translate('usageLimitWarning', { site: status.rule }));
  }
  const wait = (status.left > WARNING_MILLISECONDS ? status.left - WARNING_MILLISECONDS : status.left) + 250;
  limitTimer = setTimeout(usageSoon, Math.min(wait, MINUTE_MILLISECONDS)); // (each sync also keeps the stretch from looking slept through)
  await chrome.alarms.create(USAGE_LIMIT_ALARM, { when: now + wait }).catch(() => {});
}
// A tab that opens a page: blocked at once when its site may not be shown now.
async function guardTab(tab) {
  const site = tab && !tab.incognito ? siteOf(tab.url) : '';
  if (!site) return;
  const preferences = await currentPreferences();
  const rules = [...Object.keys(preferences.usageLimits || {}), ...(preferences.focusSites || [])];
  if (!matchingRule(site, rules)) return;
  const block = await blockOf(site, preferences);
  if (block) await chrome.tabs.update(tab.id, { url: LIMIT_URL + '?' + new URLSearchParams({ reason: block.reason, site: block.rule, url: tab.url }) }).catch(() => {});
}

// ---- focus mode: { phase: 'focus' | 'break', start, end, round, rounds, focusMinutes, breakMinutes } (KEY.FOCUS)
// Its phases end on a timer while this worker runs, else on an alarm; the toolbar badge shows the minutes left.
async function startFocus(minutes) {
  const preferences = await currentPreferences();
  const length = Math.min(240, Math.max(1, Math.round(Number(minutes) || preferences.focusMinutes || 25)));
  if (await readFocus()) await endFocus();
  const now = Date.now();
  const focus = { phase: 'focus', start: now, end: now + length * MINUTE_MILLISECONDS, round: 1, rounds: preferences.focusRounds || 1, focusMinutes: length, breakMinutes: preferences.breakMinutes ?? 5 };
  await chrome.storage.local.set({ [KEY.FOCUS]: focus });
  scheduleFocus(focus);
  for (const rule of preferences.focusSites || []) await blockTabs('focus', rule);
  await loadLang();
  await toastShown(translate('focusStartedToast', { minutes: length }));
  return { ok: true, focus };
}
// The time focused from `from` to `to` (`round`: a whole focus phase), counted.
const countFocus = async (from, to, round, preferences) => { if (to > from) await changeDays(daysOf(from, to), (records) => addFocus(records, from, to, round), preferences); };
async function endFocus() {
  const focus = await readFocus();
  clearTimeout(focusTimer);
  await chrome.alarms.clear(FOCUS_ALARM).catch(() => {});
  if (!focus) return { ok: true };
  if (focus.phase === 'focus') await countFocus(focus.start, Math.min(Date.now(), focus.end), false, await currentPreferences());
  await chrome.storage.local.remove(KEY.FOCUS);
  await releaseTabs();
  return { ok: true };
}
function scheduleFocus(focus) {
  clearTimeout(focusTimer);
  const left = focus.end - Date.now();
  const nextMinute = left % MINUTE_MILLISECONDS || MINUTE_MILLISECONDS; // (when the badge's number changes)
  focusTimer = setTimeout(() => usageInTurn(advanceFocus), Math.max(0, Math.min(left, nextMinute)) + 50);
  chrome.alarms.create(FOCUS_ALARM, { when: focus.end }).catch(() => {});
}
// A phase ended: its focus time counted, the next phase begun (focus -> its break -> the next round), said on the page.
async function advanceFocus() {
  const focus = await readFocus();
  if (!focus) return;
  const now = Date.now();
  if (now < focus.end) { updateBadge(); return scheduleFocus(focus); }
  const preferences = await currentPreferences();
  let next = focus;
  while (next && next.end <= now) { // (the phases this worker slept through, too)
    if (next.phase === 'focus') await countFocus(next.start, next.end, true, preferences);
    next = nextPhase(next, next.end);
  }
  await loadLang();
  if (!next) {
    await chrome.storage.local.remove(KEY.FOCUS);
    await chrome.alarms.clear(FOCUS_ALARM).catch(() => {});
    await releaseTabs();
    return toastShown(translate('focusDoneToast'));
  }
  await chrome.storage.local.set({ [KEY.FOCUS]: next });
  scheduleFocus(next);
  if (next.phase === 'break') {
    await releaseTabs();
    return toastShown(translate('focusBreakToast', { minutes: next.breakMinutes }));
  }
  for (const rule of preferences.focusSites || []) await blockTabs('focus', rule);
  return toastShown(translate('focusRoundToast', { round: next.round, rounds: next.rounds }));
}

// What the switcher's dashboard and the "Time’s up" page ask (MESSAGE.USAGE).
async function usageAction(message, fromLimitPage) {
  const site = typeof message.site === 'string' && message.site.length <= USAGE_SITE_MAX ? message.site : '';
  if (message.action === 'focus-end') return endFocus();
  if (fromLimitPage) {
    const preferences = await currentPreferences();
    const today = usageDayOf(Date.now());
    const stored = await chrome.storage.local.get([KEY.USAGE_LIMIT_DAY, usageDayKey(today)]);
    const limitDay = limitDayOf(stored[KEY.USAGE_LIMIT_DAY], today);
    const limit = site && (preferences.usageLimits || {})[site];
    const moreLeft = Math.max(0, (preferences.limitMore ?? 1) - (limitDay.more[site] || 0));
    if (message.action === 'limit-state') {
      const focus = await readFocus();
      return { ok: true, spent: ruleTime(stored[usageDayKey(today)], site), minutes: limit ? limit.minutes : 0, moreLeft, focusStart: isFocusing(focus) ? focus.start : 0, focusEnd: isFocusing(focus) ? focus.end : 0 };
    }
    if (!limit || (message.action !== 'limit-more' && message.action !== 'limit-ignore')) return { ok: false };
    if (message.action === 'limit-more') {
      if (!moreLeft) return { ok: false };
      limitDay.more[site] = (limitDay.more[site] || 0) + 1;
    } else if (!limitDay.ignore.includes(site)) limitDay.ignore.push(site);
    await chrome.storage.local.set({ [KEY.USAGE_LIMIT_DAY]: limitDay });
    await releaseTabs();
    return { ok: true };
  }
  switch (message.action) {
    case 'flush': await syncUsage(); return { ok: true };
    case 'focus-start': return startFocus(message.minutes);
    case 'delete-site': case 'delete-all': {
      const days = (await chrome.storage.local.get(KEY.USAGE_DAYS))[KEY.USAGE_DAYS] || [];
      if (message.action === 'delete-all') {
        await chrome.storage.local.remove([KEY.USAGE_DAYS, KEY.USAGE_LIMIT_DAY, ...days.map(usageDayKey)]);
        await chrome.storage.session.remove(KEY.USAGE_SEGMENT);
        return { ok: true };
      }
      if (!site) return { ok: false };
      const stored = await chrome.storage.local.get(days.map(usageDayKey));
      const writes = {};
      for (const [key, record] of Object.entries(stored)) if (record && record.s && record.s[site]) { delete record.s[site]; writes[key] = record; }
      await chrome.storage.local.set(writes);
      const state = await readUsageState();
      if (state.open && state.open.site === site) await chrome.storage.session.set({ [KEY.USAGE_SEGMENT]: { ...state, open: { ...state.open, start: Date.now() } } }); // (its open stretch too)
      return { ok: true };
    }
    default: return { ok: false };
  }
}
// What the switcher's dashboard and the "Time’s up" page ask (MESSAGE.USAGE; the answer then goes to `respond`).
function usageMessage(message, sender, respond) {
  if (typeof message.action !== 'string') return false;
  const fromLimitPage = isOwnUrl(sender.url, LIMIT_PAGE);
  if (!fromLimitPage && !fromSwitcher(sender)) return false;
  usageInTurn(() => usageAction(message, fromLimitPage)).then((reply) => respond(reply || { ok: false }));
  return true;
}

// Kept current: what is on screen, the user away, the settings, a phase's end; and every minute (the badge too).
function syncUsageAlarm(preferences, focus) {
  if (preferences.usageTracking === false && !focus) return chrome.alarms.clear(USAGE_ALARM).catch(() => {});
  return chrome.alarms.get(USAGE_ALARM).then((alarm) => alarm || chrome.alarms.create(USAGE_ALARM, { periodInMinutes: 1 })).catch(() => {});
}
async function usageTick() {
  await syncUsage();
  const focus = await readFocus();
  if (focus) await advanceFocus();
  await releaseTabs(); // (a new day)
  syncUsageAlarm(await currentPreferences(), focus);
}
async function usageStarted() {
  const [preferences, focus] = await Promise.all([currentPreferences(), readFocus()]);
  if (chrome.idle) chrome.idle.setDetectionInterval(idleSeconds(preferences));
  await syncUsageAlarm(preferences, focus);
  await syncUsage();
  if (focus) await advanceFocus();
}
chrome.tabs.onActivated.addListener(() => usageSoon());
chrome.tabs.onUpdated.addListener((tabId, changes, tab) => {
  if (changes.url) usageInTurn(() => guardTab(tab));
  if (tab.active && (changes.url || changes.audible !== undefined)) usageSoon();
});
chrome.tabs.onRemoved.addListener(() => usageSoon());
chrome.windows.onFocusChanged.addListener(() => usageSoon());
if (chrome.idle) chrome.idle.onStateChanged.addListener(() => usageSoon());
// (not runtime.onSuspend: the alarm counts every minute already, and in Firefox the storage.onChanged a write there sends
// the background calls the suspension off, so it would never sleep)
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === USAGE_ALARM) usageInTurn(usageTick);
  else if (alarm.name === USAGE_LIMIT_ALARM) usageSoon();
  else if (alarm.name === FOCUS_ALARM) usageInTurn(advanceFocus);
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[KEY.FOCUS]) { updateBadge(); updateBadgeColor(); menusSoon(); }
  if (area !== 'local' || !changes[KEY.PREFERENCES]) return;
  usageInTurn(async () => {
    const preferences = await readPreferences();
    if (chrome.idle) chrome.idle.setDetectionInterval(idleSeconds(preferences));
    await syncUsage(); // (turned off: counted up to now, and no more)
    await releaseTabs(); // (a limit raised or removed, a site taken off the focus list)
    await syncUsageAlarm(preferences, await readFocus());
  });
});
usageInTurn(usageStarted);

// ---------------------------------------------------------------- shortcuts on web pages
// Alt+Shift with a letter or a digit on a page (hotkey.js), done here for the page's own tab and said on it; Ctrl+Alt with a
// letter: a page tool on it ('tool', message.tool).
const markdownLink = (tab) => '[' + String(tab.title || siteScope(tab.url).name).replace(/([[\]])/g, '\\$1') + '](' + tab.url + ')';
async function pageKeyAction(tab, message) {
  await loadLang();
  const say = (text) => pageToast(tab.id, text);
  switch (message.action) {
    case 'copy': return { copy: markdownLink(tab) }; // copied in the page, which has the keyboard
    case 'copied': say(message.ok === true ? translate('pageToastCopied') : translate('copyFailed')); return null;
    case 'star': say((await toggleStar(tab.url, tab.title || '')) ? translate('pageToastStarred') : translate('pageToastUnstarred')); return null;
    case 'pin': { const pinned = !tab.pinned; await chrome.tabs.update(tab.id, { pinned }); say(pinned ? translate('pageToastPinned') : translate('pageToastUnpinned')); return null; }
    case 'mute': { const muted = !(tab.mutedInfo && tab.mutedInfo.muted); await chrome.tabs.update(tab.id, { muted }); say(muted ? translate('pageToastMuted') : translate('pageToastUnmuted')); return null; }
    case 'duplicate': { // (as the switcher's Duplicate: right after it, in its group, the tab it came from as its opener)
      const copy = await chrome.tabs.create({ url: tab.url, windowId: tab.windowId, index: tab.index + 1, active: true, pinned: !!tab.pinned, openerTabId: tab.id });
      if (tab.groupId >= 0 && !tab.pinned && copy && copy.groupId !== tab.groupId && chrome.tabs.group) await chrome.tabs.group({ tabIds: copy.id, groupId: tab.groupId }).catch(() => {});
      return null;
    }
    case 'last': return goToLastTab(tab);
    case 'site': trigger(0, tab, 'key', false, false, 'site:' + siteScope(tab.url).prefix); return null; // the switcher, on this site's tabs
    case 'jump': trigger(0, tab, 'key', false, false, '', 'jump'); return null; // the switcher, with the jump letters on its cards
    case 'workspace': return goToWorkspace(tab, Number.isInteger(message.key) ? message.key : -1);
    case 'workspace-add': return addPageToWorkspace(tab);
    case 'workspace-previous': return goToPreviousWorkspace(tab);
    case 'workspace-next-in-order': return goToWorkspaceInOrder(tab, 1);
    case 'workspace-previous-in-order': return goToWorkspaceInOrder(tab, -1);
    case 'tool':
      if (!PAGE_TOOL_IDS.includes(message.tool)) return null;
      if (message.tool === 'colors') { trigger(0, tab, 'icon', false, false, '', 'color'); return null; } // (the switcher's own dialog)
      return pageTool(tab, message.tool, say);
    default: return null;
  }
}
// Alt+Shift+Z: the tab used before this one (as a quick Alt+Q tap, without the switcher).
async function goToLastTab(tab) {
  for (const id of await getMru()) {
    if (id === tab.id) continue;
    const other = await chrome.tabs.get(id).catch(() => null);
    if (!other || ownPage(other.url) || !!other.incognito !== !!tab.incognito) continue; // (private windows and the others stay apart)
    await chrome.tabs.update(other.id, { active: true });
    await chrome.windows.update(other.windowId, { focused: true }).catch(() => {});
    return null;
  }
  pageToast(tab.id, translate('pageToastNoLastTab'));
  return null;
}
// Alt+Shift+1…9: the workspace with that key (utils/workspaces.js), Alt+Shift+0 all tabs.
async function goToWorkspace(tab, key) {
  if (key === 0) { await workspaceAction({ action: 'leave' }, currentPreferences); pageToast(tab.id, translate('pageToastAllTabs')); return null; }
  const workspace = (await getWorkspaces()).list.find((x) => x.key === key);
  if (!workspace) { pageToast(tab.id, translate('pageToastNoWorkspace', { key: String(key) })); return null; }
  return switchFromPage(tab, workspace);
}
// Alt+Shift+`: back to the workspace in use before this one (all tabs, when none was).
async function goToPreviousWorkspace(tab) {
  const { list, current, last } = await getWorkspaces();
  const previous = list.find((x) => x.id === last);
  if (previous) return switchFromPage(tab, previous);
  if (!current) { pageToast(tab.id, translate('pageToastNoPreviousWorkspace')); return null; }
  await workspaceAction({ action: 'leave' }, currentPreferences);
  pageToast(tab.id, translate('pageToastAllTabs'));
  return null;
}
// Alt+Shift+] / Alt+Shift+[: the next (`step` 1) or the previous (-1) workspace in their order (as the switcher's buttons
// are), from the last round to the first; from All tabs, the first or the last.
async function goToWorkspaceInOrder(tab, step) {
  const { list, current } = await getWorkspaces();
  if (!list.length) return null;
  const at = list.findIndex((x) => x.id === current);
  return switchFromPage(tab, list[at < 0 ? (step > 0 ? 0 : list.length - 1) : (at + step + list.length) % list.length]);
}
// Switching from a page (utils/workspace-tabs.js): its tab used last is shown, or all its tabs open when none is; the page
// says which. From one of its tabs already, or when it has no tab at all, the switcher shows its tabs (or that it has none).
// `shown`: the tab on screen, when `tab` is one behind it (right-clicked in Firefox's tab strip): that one is shown when it
// is one of the workspace's own tabs; else it is as from the page on screen (which is the one left as it is, as you leave).
async function switchFromPage(tab, workspace, shown = tab) {
  const behind = tab.id !== shown.id && ownsTab(workspace, tab, await getWorkspaceTabs().catch(() => ({})));
  const answer = await workspaceAction({ action: 'switch', id: workspace.id, sourceTabId: behind ? tab.id : shown.id }, currentPreferences);
  if (!answer.ok) return null;
  if (answer.state === 'here' && behind) {
    await chrome.tabs.update(tab.id, { active: true });
    pageToastSoon(tab.id, translate('pageToastWorkspace', { name: workspace.name })); // (it may be asleep: loading again)
  } else if (answer.state === 'here' || answer.state === 'empty') trigger(0, shown);
  else if (answer.state === 'opened') pageToastSoon(answer.tabId, translate('pageToastWorkspaceOpened', { name: workspace.name, count: answer.opened }));
  else if (answer.state === 'shown') pageToastSoon(answer.tabId, translate('pageToastWorkspace', { name: workspace.name })); // (it may be asleep: loading again)
  return null;
}
// Alt+Shift+A: this tab into the workspace in use (it stays in it when it closes).
async function addPageToWorkspace(tab) {
  const { list, current } = await getWorkspaces();
  const workspace = list.find((x) => x.id === current);
  if (!workspace) { pageToast(tab.id, translate('pageToastNoCurrentWorkspace')); return null; }
  return addTabToWorkspace(tab, workspace);
}
// The tab into `workspace` (Alt+Shift+A, the page's right-click menu), said on the page (`say`: on the one on screen).
async function addTabToWorkspace(tab, workspace, say = (text) => pageToast(tab.id, text)) {
  if (!isMemberUrl(tab.url)) { say(translate('pageToastCantAddPage')); return null; }
  const answer = await workspaceAction({ action: 'add', id: workspace.id, tabIds: [tab.id] }, currentPreferences);
  if (answer.ok) say(addedText(answer, workspace));
  return null;
}
// What adding a page to `workspace` did (utils/workspace-tabs.js answers { added, kept, skipped }), said. Nothing added,
// kept or skipped: the tab was not there to add (closed meanwhile).
const addedText = (answer, workspace) => (answer.added ? translate('pageToastAddedToWorkspace', { name: workspace.name })
  : answer.kept ? translate('pageToastAlreadyInWorkspace', { name: workspace.name })
  : answer.skipped ? translate('pageToastWorkspaceFull', { name: workspace.name }) : translate('pageToastCantAddPage'));
// MESSAGE.WORKSPACE, as asked; a switch that opened the workspace's tabs says so on the one shown (the switcher has closed).
// So does closing one from the switcher drawn over one of its tabs (`notify`: it closed with them, it can offer no Undo): on
// the tab its window (`windowId`) shows then, with how to open them again.
async function workspaceFromSwitcher(message) {
  const answer = await workspaceAction(message, currentPreferences);
  if (message.action === 'switch' && answer.state === 'opened') {
    await loadLang();
    pageToastSoon(answer.tabId, translate('pageToastWorkspaceOpened', { name: answer.name, count: answer.opened }));
  }
  if (message.action === 'close' && message.notify === true && answer.ok && Number.isInteger(message.windowId)) {
    const workspace = (await getWorkspaces()).list.find((x) => x.id === message.id);
    if (workspace) {
      await loadLang();
      toastInWindow(message.windowId, translate('pageToastWorkspaceClosed', { name: workspace.name, count: answer.memberIds.length, key: workspace.key ? String(workspace.key) : 'none' }));
    }
  }
  return answer;
}

// ---------------------------------------------------------------- the browser's own right-click menus (utils/context-menus.js)
// On a page: add it to a workspace (or take it out: its checkmark) or to a new one, switch workspaces, star it, snooze it,
// archive it, copy its title and link, show its site's tabs. On a link: add it to a workspace, or open it in one. On the
// toolbar button: the workspaces, saving the window as a workspace (the switcher asks its name), closing duplicate tabs (the
// switcher shows them first, as its palette does), Settings, What's new. In Firefox, on a tab of the tab strip: the page's
// items, for that tab. Each says on the page on screen what it did, as the shortcuts on web pages do. Settings -> Behaviour
// can turn off those of pages, links and tabs (browserMenus).
// Made again when what they list changes (the workspaces, the language, that setting), kept current otherwise (the
// checkmarks: the page shown, its star, the workspace in use), a moment after each change, as Chrome never says when one is
// about to show (Firefox does: they are made right for its tab then). A checkmark that is not current yet when its menu
// shows does no harm: its item does what its checkmark says once clicked.
const menus = chrome.menus || chrome.contextMenus || null; // (Firefox: menus, its own name, whose API has the tab strip's menu: scripts/firefox.js)
const MENUS_MILLISECONDS = 150; // a burst of changes (going through tabs) is one update
// What they show, as last read (null: read again when next needed); every change to these is heard below. The workspaces:
// as the rest of this worker last read them (utils/workspace-tabs.js), read once for all after they change.
let menuStars = null, menuBindings = null;
const readAgainOnFailure = (promise, forget, fallback) => promise.catch(() => { forget(); return fallback; });
const menuData = () => Promise.all([
  knownWorkspaces().catch(() => ({ list: [], current: null, last: null })),
  menuStars ||= readAgainOnFailure(getStars(), () => { menuStars = null; }, {}),
  menuBindings ||= readAgainOnFailure(getWorkspaceTabs(), () => { menuBindings = null; }, {}),
]);
const forgetMenuData = () => { menuStars = null; menuBindings = null; menuSnippetList = null; workspacesChanged(); };
// The tab whose page the menus show (the one shown in the window used last), or null.
const menuTab = () => chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(([tab]) => tab || null, () => null);
async function menuTexts() {
  await loadLang();
  return {
    add: translate('menuAddToWorkspace'), addNew: translate('menuNewWorkspace'), switchTo: translate('menuSwitchWorkspace'), allTabs: translate('workspaceAll'),
    star: translate('menuStar'), snooze: translate('menuSnooze'), archive: translate('paletteArchive'), copy: translate('paletteCopyMarkdown'), site: translate('menuSiteTabs'),
    snoozes: { hour: translate('snoozeOneHour'), evening: translate('snoozeEvening'), tomorrow: translate('snoozeTomorrow'), 'tomorrow-evening': translate('snoozeTomorrowEvening'), week: translate('snoozeWeek') },
    addLink: translate('menuAddLink'), openLink: translate('menuOpenLink'),
    downloads: translate('downloadHeading'), downloadManager: translate('menuDownloadManager'), media: translate('downloadsTitle'), mediaItems: { show: translate('menuMediaShow'), video: translate('menuMediaBestVideo'), audio: translate('menuMediaBestAudio'), image: translate('menuMediaImages') },
    mediaVideo: translate('menuDownloadVideo'), mediaAudio: translate('menuDownloadAudio'), linkMedia: translate('menuLinkMedia'), pictureInPicture: translate('pictureInPicture'), preview: translate('menuPreviewLink'),
    workspaces: translate('menuWorkspaces'), saveWindow: translate('paletteWorkspaceSaveWindow'), duplicates: translate('paletteDuplicates'), settings: translate('settings'), whatsNew: translate('whatsNewMenu'),
    highlight: translate('menuHighlight'), highlightNote: translate('menuHighlightNote'), highlightsPanel: translate('menuHighlightsPanel'),
    pageTools: translate('pageToolsTitle'),
    pageToolItems: { qr: translate('pageToolQr'), scan: translate('pageToolScan'), color: translate('pageToolColor'), inspect: translate('pageToolInspect'), measure: translate('pageToolMeasure'),
      screenshot: translate('pageToolScreenshot'), hide: translate('pageToolHide'), edit: translate('pageToolEdit'), outline: translate('pageToolOutline'), 'sticky-notes': translate('pageToolStickyNotes'),
      'sticky-notes-hide': translate('pageToolStickyNotesHide'), draw: translate('pageToolDraw'),
      responsive: translate('pageToolResponsive'), 'live-reload': translate('pageToolLiveReload'), environments: translate('pageToolEnvironments'), layout: translate('pageToolLayout'),
      'site-data': translate('pageToolSiteData'), 'page-errors': translate('pageToolPageErrors'), 'broken-links': translate('pageToolBrokenLinks'),
      'url-parameters': translate('pageToolUrlParameters'), accessibility: translate('pageToolAccessibility'), 'form-filler': translate('pageToolFormFiller'),
      'site-code': translate('pageToolSiteCode'), 'request-rules': translate('pageToolRequestRules') },
    editImage: translate('menuEditImage'), qrImage: translate('menuQrImage'), qrLink: translate('menuQrLink'), qrText: translate('menuQrText'),
    usage: translate('usageTitle'), usageItems: { show: translate('menuUsageShow'), focusStart: translate('focusStart'), focusEnd: translate('focusEnd') }, more: translate('actionMore'),
    network: translate('networkInspect'),
    watchPage: translate('menuWatchPage'), watchPart: translate('menuWatchPart'), watched: translate('watchTitle'),
    insertSnippet: translate('menuInsertSnippet'), moreSnippets: translate('menuMoreSnippets'), saveSnippet: translate('menuSaveSnippet'), snippets: translate('snippetsTitle'),
  };
}
// Bring them up to date, for `tab` (Firefox says which; else the tab shown). Resolves to whether anything changed. Settings
// -> Behaviour can leave out those of pages and links (browserMenus): the toolbar button's own menu stays.
let menusTimer = 0, menusRun = Promise.resolve(false), eveningAt = 0;
async function updateMenus(tab = undefined) {
  const [[workspaces, stars, bindings], texts, shown, preferences, focus, snippets] = await Promise.all([menuData(), menuTexts(), tab === undefined ? menuTab() : tab, currentPreferences(), readFocus().catch(() => null), menuSnippets()]);
  const page = shown && !shown.incognito && !ownPage(shown.url) ? shown : null;
  const states = menuStates(workspaces, page, { starred: !!(page && stars[normalizeUrl(page.url)]), bindings, focusing: !!focus });
  const changed = await applyMenus(menus, menuItems(workspaces, texts, { tabStrip: IS_FIREFOX, pages: preferences.browserMenus !== false, pictureInPicture: !IS_FIREFOX, snippets }), states);
  // At 17:00 "This evening" gives way to "Tomorrow evening", and comes back at midnight: an alarm wakes this worker then
  // (a timer would be lost as it sleeps).
  const next = nextSnoozeChange() + 1000;
  if (next !== eveningAt) { eveningAt = next; Promise.resolve().then(() => chrome.alarms.create(MENUS_ALARM, { when: next })).catch(() => {}); }
  return changed;
}
const menusInTurn = (task) => (menusRun = menusRun.then(task).catch(() => false));
function menusSoon(delay = MENUS_MILLISECONDS) {
  if (!menus) return;
  clearTimeout(menusTimer);
  menusTimer = setTimeout(() => menusInTurn(() => updateMenus()), delay);
}
if (menus) {
  menus.onClicked.addListener((info, tab) => {
    menusInTurn(() => forgetMenuStates()); // (the browser has moved the checkmark it showed: they are all given again)
    if (info.menuItemId === 'picture-in-picture') { pictureInPictureFromMenu(info, tab).catch(() => {}); return; } // (at once: inside the click)
    menuClicked(info, tab).catch(() => {}).finally(() => menusSoon());
  });
  // (Firefox: what they show is read anew for it, as a star or a workspace changed a moment ago elsewhere may not have been
  // heard of here yet, and the menu stays as it shows)
  if (menus.onShown && menus.refresh) menus.onShown.addListener((info, tab) => { menusInTurn(() => { forgetMenuData(); return updateMenus(tab || null); }).then((changed) => { if (changed) menus.refresh(); }); });
}
chrome.tabs.onActivated.addListener(() => menusSoon());
// Another window brought to the front: at once (a right-click into a window behind brings it to the front just before its
// menu shows).
chrome.windows.onFocusChanged.addListener((windowId) => { if (windowId !== chrome.windows.WINDOW_ID_NONE) menusSoon(0); });
chrome.tabs.onUpdated.addListener((tabId, changes, tab) => { if (changes.url && tab.active) menusSoon(); });
chrome.storage.onChanged.addListener((changes, area) => {
  const changed = (change, name) => change && ((change.newValue || {})[name] !== (change.oldValue || {})[name]);
  if (area === 'local' && changes[KEY.WORKSPACES]) menusSoon();
  if (area === 'local' && changes[KEY.STARS]) { menuStars = null; menusSoon(); }
  if (area === 'local' && changes[KEY.SNIPPETS]) { menuSnippetList = null; menusSoon(); }
  if (area === 'local' && (changed(changes[KEY.PREFERENCES], 'lang') || changed(changes[KEY.PREFERENCES], 'browserMenus'))) menusSoon(); // (their language; whether pages and links have them)
  if (area === 'session' && changes[KEY.WORKSPACE_TABS]) { menuBindings = null; menusSoon(); }
});
chrome.alarms.onAlarm.addListener((alarm) => { if (alarm.name === MENUS_ALARM) menusSoon(0); });
// Made at once as this worker starts, when they aren't known to be there: the browser has just started (Chrome keeps them
// while the worker sleeps, and storage.session what they are). Made again when the extension is installed or updated (an
// update may drop them).
chrome.runtime.onInstalled.addListener(() => { forgetMenus(); menusSoon(); });
if (menus) menusInTurn(async () => ((await menusKnown()) ? false : updateMenus()));

// What a click on an item does, to the tab it was on (the toolbar button's: the tab shown in its window). Said on the page on
// screen: a tab of Firefox's tab strip that isn't the one shown (`shown`) can't show it.
const PRIVATE_MENU_ITEMS = ['copy', 'site', 'settings', 'whats-new', 'duplicates', 'downloader', 'download-manager', 'media', 'media-video', 'media-audio',
  'link-media', 'page-tools', 'qr-image', 'qr-link', 'qr-text', 'network', 'toolbar-network', 'snippet', 'snippets'];
async function menuClicked(info, clicked) {
  const tab = clicked && Number.isInteger(clicked.id) && clicked.id >= 0 ? clicked : await menuTab();
  if (info.menuItemId === 'usage:focus-start') return usageInTurn(() => startFocus());
  if (info.menuItemId === 'usage:focus-end') return usageInTurn(endFocus);
  if (!tab || ownPage(tab.url)) return null;
  await loadLang();
  const shown = tab.active ? tab : (await chrome.tabs.query({ active: true, windowId: tab.windowId }).catch(() => []))[0] || tab;
  const say = (text) => pageToast(shown.id, text);
  const { item, detail } = menuChoice(info.menuItemId);
  // In a private window, only what keeps nothing of it: the rest (stars, workspaces, highlights, watches...) would.
  if (tab.incognito && !PRIVATE_MENU_ITEMS.includes(item)) { say(translate('pageToastPrivateWindow')); return null; }
  const workspace = detail && detail !== 'all' && ['add', 'switch', 'workspaces', 'link-add', 'link-open'].includes(item) ? (await getWorkspaces()).list.find((x) => x.id === detail) : null;
  const linkTitle = typeof info.linkText === 'string' ? info.linkText : ''; // (Firefox says what the link reads)
  // A checkmark's item does what its checkmark says now (null: not one), not the other way round from how things are: one
  // that wasn't current yet as its menu showed can't do the opposite of what was chosen.
  const ticked = typeof info.checked === 'boolean' ? info.checked : null;
  switch (item) {
    case 'add': return workspace ? setWorkspaceTab(tab, workspace, ticked, say) : null;
    case 'add-new': return newWorkspaceWithPage(tab, shown, say);
    case 'switch': case 'workspaces': return detail === 'all' ? goToWorkspace(shown, 0) : workspace ? switchFromPage(tab, workspace, shown) : null;
    case 'star': return starPage(tab, ticked, say);
    case 'snooze': return snoozeFromPage(tab, menuSnoozeAt(detail), say);
    case 'archive': return archiveFromPage(tab, say);
    case 'copy': return copyFromPage(tab, info.frameId);
    case 'site': trigger(0, shown, 'icon', false, false, 'site:' + siteScope(tab.url).prefix); return null; // (as Alt+Shift+F)
    case 'link-add': return workspace ? addLinkToWorkspace(tab, workspace, info.linkUrl, linkTitle) : null;
    case 'link-open': return workspace ? openLinkInWorkspace(tab, workspace, info.linkUrl, linkTitle) : null;
    case 'settings': case 'whats-new': case 'duplicates': case 'save-window': trigger(0, tab, 'icon', false, false, '', item); return null; // (the switcher, showing that at once)
    case 'downloader': trigger(0, tab, 'icon', false, false, '', 'downloads'); return null;
    case 'usage': trigger(0, shown, 'icon', false, false, '', 'usage'); return null;
    case 'download-manager': await openDownloadPage(shown, true); return null;
    case 'media': return detail === 'show' ? (trigger(0, shown, 'icon', false, false, '', 'downloads'), null) : mediaFromPage(tab, detail, say);
    case 'media-video': case 'media-audio': return mediaElement(tab, shown, item.slice(6), info.srcUrl, say);
    case 'link-media': return isWebLink(info.linkUrl) ? (trigger(0, shown, 'icon', false, false, '', 'downloads:link:' + info.linkUrl), null) : null;
    case 'highlight': case 'highlight-note':
      // (text in a frame of the page: the highlighter is the top frame's only)
      if (Number.isInteger(info.frameId) && info.frameId > 0) { say(translate('pageToastHighlightFrame')); return null; }
      await highlightInPage(tab, item === 'highlight' ? 'highlight' : 'note');
      return null;
    case 'highlights-panel': await highlightInPage(shown, 'panel'); return null;
    case 'page-tools':
      if (detail === 'sticky-notes') return stickyNotesInPage(tab, say, { action: 'add', from: 'menu' });
      return MENU_PAGE_TOOLS.includes(detail) ? pageTool(tab, detail, say) : null;
    case 'edit-image': return typeof info.srcUrl === 'string' && info.srcUrl ? (await editPicture(info.srcUrl, tab, info.frameId).catch(() => say(translate('actionFailed'))), null) : null;
    case 'qr-image': return scanForCodes(tab, say, info.srcUrl);
    case 'qr-link': return isWebLink(info.linkUrl) ? (trigger(0, shown, 'icon', false, false, '', 'qr:' + info.linkUrl), null) : null;
    case 'qr-text': return typeof info.selectionText === 'string' && info.selectionText.trim() ? (trigger(0, shown, 'icon', false, false, '', 'qr:' + info.selectionText.trim().slice(0, LAUNCH_LINK_MAX)), null) : null;
    case 'network': case 'toolbar-network': return networkFromPage(tab, say);
    case 'watch-page': return watchFromPage(tab, shown);
    case 'watch-part': return pickInPage(tab).then(() => null);
    case 'watched': trigger(0, tab, 'icon', false, false, '', 'watch'); return null;
    case 'snippet': return detail === 'more' ? snippetPickerFromMenu(tab, info.frameId) : isSnippetId(detail) ? snippetFromMenu(tab, info.frameId, detail) : null;
    case 'snippet-save': return saveSnippetFromPage(tab, info, shown);
    case 'snippets': trigger(0, tab, 'icon', false, false, '', 'snippets'); return null;
    case 'link-preview': return previewFromMenu(tab, info.linkUrl);
    default: return null;
  }
}
// "Inspect network": the network inspector (network.js) for the tab, beside it or in a window of its own.
async function networkFromPage(tab, say) {
  if (!isInspectableUrl(tab.url)) { say(translate('networkCannotInspect')); return null; }
  await openNetworkInspector(tab).catch(() => say(translate('actionFailed')));
  return null;
}
// "Preview link": in a preview on the page it is on; where the page can't show one (the browser lets no extension in, or
// its scripts aren't there yet), in a new tab next to it.
async function previewFromMenu(tab, url) {
  if (!isWebLink(url) || await showInTab(tab.id, url)) return null;
  await chrome.tabs.create({ url, index: tab.index + 1, openerTabId: tab.id, windowId: tab.windowId }).catch(() => {});
  return null;
}
// "Add to workspace" ▸ a workspace: the tab into it when its checkmark is ticked, out of it when not (`ticked` null: the
// other way round from now).
async function setWorkspaceTab(tab, workspace, ticked, say) {
  const member = pageMember(workspace, tab, await getWorkspaceTabs().catch(() => ({})));
  if (ticked ?? !member) {
    if (!member) return addTabToWorkspace(tab, workspace, say);
    say(translate('pageToastAlreadyInWorkspace', { name: workspace.name }));
    return null;
  }
  if (!member) { say(translate('pageToastNotInWorkspace', { name: workspace.name })); return null; }
  const answer = await workspaceAction({ action: 'remove', id: workspace.id, memberIds: [member.id] }, currentPreferences);
  if (answer.ok) say(translate('pageToastRemovedFromWorkspace', { name: workspace.name }));
  return null;
}
// "Star this page": starred when its checkmark is ticked, its star taken off when not (`ticked` null: the other way round).
async function starPage(tab, ticked, say) {
  const on = ticked === null ? await toggleStar(tab.url, tab.title || '') : await setStar(tab.url, tab.title || '', ticked);
  say(on ? translate('pageToastStarred') : translate('pageToastUnstarred'));
  return null;
}
// "Add to workspace" ▸ "New workspace with this page": named after the page's site or project, in the next free colour, with
// the next free shortcut digit (as the switcher's + makes one), the tab its first tab. Not the one in use: you stay where you
// are (Switch to workspace goes there). Then the switcher, over the page on screen (`shown`), shows its card in Settings ->
// Workspaces, its name ready to be typed over (launch show 'workspace:<id>'), and says so.
async function newWorkspaceWithPage(tab, shown, say) {
  if (!isMemberUrl(tab.url)) { say(translate('pageToastCantAddPage')); return null; }
  const id = workspaceId();
  const kept = await updateWorkspaces((workspaces) => {
    if (workspaces.list.length >= WORKSPACE_LIMITS.COUNT) return workspaces;
    const used = new Set(workspaces.list.map((x) => x.color));
    return { list: [...workspaces.list, {
      id, name: siteScope(tab.url).name || translate('workspaceDefaultName', { number: workspaces.list.length + 1 }),
      color: GROUP_COLORS.find((color) => color !== 'grey' && !used.has(color)) || 'blue', key: freeKey(workspaces.list), icon: '',
      tabs: [{ url: tab.url, title: tab.title || '', pinned: !!tab.pinned }], sites: [], groups: [], pinned: false,
    }] };
  });
  const workspace = kept.list.find((x) => x.id === id);
  if (!workspace) { say(translate('workspaceTooMany', { count: WORKSPACE_LIMITS.COUNT })); return null; }
  workspacesChanged(); // (read again now: the storage's word that they changed may come after this)
  await workspaceAction({ action: 'add', id, tabIds: [tab.id] }, currentPreferences); // (the tab is its tab now: bound to it)
  trigger(0, shown, 'icon', false, false, '', 'workspace:' + id);
  return null;
}
// "Snooze" ▸ a time: the tab closes and opens again then, as the switcher's Snooze does it (in its window, pinned if it was,
// in its tab group); said on the tab shown in its place (`say`: what went wrong, on the one on screen).
async function snoozeFromPage(tab, at, say) {
  if (!at) return null;
  const now = Date.now();
  const group = tab.groupId >= 0 && chrome.tabGroups ? groupOf(await chrome.tabGroups.get(tab.groupId).catch(() => null)) : null;
  const item = { id: `${tab.id}-${now}-0`, url: tab.url, title: tab.title || '', at, windowId: tab.windowId, pinned: !!tab.pinned, t: now, group };
  const kept = isWorthReopening(tab.url) && (await addSnoozed([item]).catch(() => [])).some((x) => x.id === item.id);
  if (!kept) { say(translate('errorSnooze')); return null; }
  if (!(await closeTab(tab.id))) { await removeSnoozed([item.id]).catch(() => {}); say(translate('errorSnooze')); return null; }
  return toastInWindow(tab.windowId, translate('snoozedCount', { count: 1, time: whenLabel(at) }));
}
// "Archive this tab": into the "Tabs Archive" bookmarks folder (as the switcher's Archive), and closed.
async function archiveFromPage(tab, say) {
  if (!isWorthReopening(tab.url) || !chrome.bookmarks) { say(translate('archiveCant')); return null; }
  const added = await addArchived([{ url: tab.url, title: tab.title || '' }]).catch(() => null);
  if (!added) { say(translate('errorArchive')); return null; }
  if (!(await closeTab(tab.id))) { await removeArchived(added.map((x) => x.id)); say(translate('errorArchive')); return null; }
  return toastInWindow(tab.windowId, translate('archivedCount', { count: 1 }));
}
// Close a tab. Resolves to whether it is closed (one closed meanwhile is).
const closeTab = (tabId) => chrome.tabs.remove(tabId).then(() => true, () => chrome.tabs.get(tabId).then(() => false, () => true));
// Said on the tab a window shows now (one that closed a tab shows another), or, when the window closed with it, on the one
// shown in the window used last. Not on a page that can't show it.
async function toastInWindow(windowId, text) {
  const [shown] = await chrome.tabs.query({ active: true, windowId }).catch(() => []);
  const tab = shown || (await menuTab());
  if (tab && INJECTABLE.test(tab.url || tab.pendingUrl || '')) await pageToastSoon(tab.id, text);
  return null;
}
// "Media downloader" ▸ "Download the best video" / "Download the sound" / "Download all pictures": found and downloaded
// without opening the list (utils/media-downloads.js: downloadFromPage), said on the page as it goes (finding takes a moment:
// the sites are asked too).
async function mediaFromPage(tab, kind, say) {
  if (!MENU_MEDIA.includes(kind)) return null;
  say(translate('pageToastMediaLooking'));
  const answer = await downloadFromPage(tab.id, kind).catch(() => null);
  if (answer && !answer.count) say(translate('pageToastMediaNone', { kind }));
  else if (!answer || !(answer.direct + answer.managed)) say(translate('downloadsFailed'));
  else if (kind === 'image') say(translate('pageToastImagesDownloading', { count: answer.count }));
  else say(translate('pageToastMediaDownloading', { name: answer.name }));
  return null;
}
// "Download this video" / "Download this audio", on one: its source, downloaded as it is. One whose source the page makes
// itself (a blob: a player fed piece by piece, as YouTube's) has no address to download: the downloader opens on its kind,
// where the site's own files are.
async function mediaElement(tab, shown, kind, url, say) {
  if (typeof url !== 'string' || !/^(https?:|data:)/i.test(url)) { trigger(0, shown, 'icon', false, false, '', 'downloads:' + kind); return null; }
  const answer = await downloadElement(tab.id, { url, kind }).catch(() => null);
  if (!answer || !(answer.direct + answer.managed)) say(translate('downloadsFailed'));
  else say(answer.managed ? translate('downloadsManaged', { count: 1 }) : translate('downloadsStarted', { count: 1 }));
  return null;
}
// ---------------------------------------------------------------- page tools
// The colour picker, the inspector, measuring and the QR codes found on a page are page-tools.js, run in the page only when
// asked for (the switcher's Page tools, the command palette, the page's right-click menu). The QR code of a page and the
// colour dialog are the switcher's own (launch shows 'qr' and 'color').
const PAGE_TOOLS_DELAY_MILLISECONDS = 250; // after the switcher was asked: it has gone from the page (and from its screenshot)
/** The texts page-tools.js shows (`count`: how many QR codes it shows). */
async function pageToolTexts(count = 0) {
  await loadLang();
  return {
    title: translate('pageToolsTitle'),
    inspect: translate('pageToolbarInspect'), measure: translate('pageToolbarMeasure'), color: translate('pageToolbarColor'), eyedropper: translate('pageToolbarEyedropper'), close: translate('pageToolbarClose'),
    inspectHint: translate('pageToolsInspectHint'), measureHint: translate('pageToolsMeasureHint'), colorHint: translate('pageToolsColorHint'),
    size: translate('pageToolsSize'), weight: translate('pageToolsWeight'), lineHeight: translate('pageToolsLineHeight'), letterSpacing: translate('pageToolsLetterSpacing'),
    textColor: translate('pageToolsTextColor'), background: translate('pageToolsBackground'), contrast: translate('pageToolsContrast'),
    stylesCopied: translate('pageToolsStylesCopied'), copied: translate('pageToolsCopied'), copiedColor: translate('pageToolsCopiedValue', { value: '$VALUE$' }), copyFailed: translate('pageToolsCopyFailed'), captureFailed: translate('pageToolsCaptureFailed'),
    codesFound: translate('pageToolsCodesFound', { count }), openLink: translate('pageToolsOpenLink'), copy: translate('pageToolsCopy'),
    screenshot: translate('pageToolbarScreenshot'), hide: translate('pageToolbarHide'), edit: translate('pageToolbarEdit'),
    screenshotHint: translate('pageToolsScreenshotHint'), hideKeys: translate('pageToolsHideKeys'), editHint: translate('pageToolsEditHint'),
    retake: translate('pageToolsRetake'), copyImage: translate('pageToolsCopyImage'), download: translate('pageToolsDownloadImage'),
    imageCopied: translate('pageToolsImageCopied'), screenshotSaved: translate('pageToolsScreenshotSaved'), saveFailed: translate('pageToolsSaveFailed'),
    hiddenLabel: translate('pageToolsHiddenLabel'), undo: translate('pageToolsUndo'), showAll: translate('pageToolsShowAll'),
    keepHidden: translate('pageToolsKeepHidden'), keepHiddenTip: translate('pageToolsKeepHiddenTip'), hideScope: translate('pageToolsHideScope'),
    hideSite: translate('pageToolsHideScopeOption', { scope: 'site' }), hidePage: translate('pageToolsHideScopeOption', { scope: 'page' }),
    move: translate('popupMove'), moveTip: translate('popupMoveTip'),
    outline: translate('pageToolOutline'), words: translate('pageToolsWords'), readingTime: translate('pageToolsReadingTime'), headings: translate('pageToolsHeadings'),
    links: translate('pageToolsLinks'), images: translate('pageToolsImages'), missingAlt: translate('pageToolsMissingAlt'), noHeadings: translate('pageToolsNoHeadings'),
    skippedLevel: translate('pageToolsSkippedLevel'), copyMarkdown: translate('pageToolsCopyMarkdown'), outlineCopied: translate('pageToolsOutlineCopied'),
    layout: translate('pageToolbarLayout'), layoutHint: translate('pageToolsLayoutHint'), layoutOutlines: translate('pageToolsLayoutOutlines'), layoutGrid: translate('pageToolsLayoutGrid'),
    layoutColumns: translate('pageToolsLayoutColumns'), layoutGutter: translate('pageToolsLayoutGutter'), layoutWidth: translate('pageToolsLayoutWidth'), layoutWidthHint: translate('pageToolsLayoutWidthHint'),
    layoutNext: translate('pageToolsLayoutNext'), layoutOverflowing: translate('pageToolsLayoutOverflowing'), layoutNoOverflow: translate('pageToolsLayoutNoOverflow'),
    visibleArea: translate('pageToolsVisibleArea'), fullPage: translate('pageToolsFullPage'), fullPageProgress: translate('pageToolsFullPageProgress', { done: '$DONE$', total: '$TOTAL$' }), fullPageCut: translate('pageToolsFullPageCut'),
    margin: translate('pageToolsMargin'), border: translate('pageToolsBorder'), padding: translate('pageToolsPadding'),
    searchHeading: translate('pageToolsSearchHeading'), metaTitle: translate('pageToolsMetaTitle'), metaDescription: translate('pageToolsMetaDescription'), metaCanonical: translate('pageToolsMetaCanonical'),
    metaLanguage: translate('pageToolsMetaLanguage'), metaViewport: translate('pageToolsMetaViewport'), metaRobots: translate('pageToolsMetaRobots'), metaOpenGraph: translate('pageToolsMetaOpenGraph'),
    metaGood: translate('pageToolsMetaGood'), metaMissing: translate('pageToolsMetaMissing'), metaNotSet: translate('pageToolsMetaNotSet'), metaTitleLength: translate('pageToolsMetaTitleLength'),
    metaDescriptionLength: translate('pageToolsMetaDescriptionLength'), metaNoIndex: translate('pageToolsMetaNoIndex'), metaOpenGraphImage: translate('pageToolsMetaOpenGraphImage'), characters: translate('pageToolsCharacters'),
  };
}
// Started in the page's top frame: page-tools.js (once), then the tool.
function startPageTools(options) {
  if (window.__tabazingPageTools) window.__tabazingPageTools.start(options);
}
// The page tools' scripts, in the order they are put in the page (utils/draggable.js before the look, which takes its styles).
const PAGE_TOOLS_FILES = Object.freeze(['utils/arrow-keys.js', 'utils/draggable.js', 'utils/element-selector.js', 'utils/page-tool-ui.js', 'page-tools.js']);
async function runPageTools(tab, options) {
  const preferences = await readPreferences();
  const hiding = { keepHidden: preferences.keepHidden !== false, hideScope: preferences.hideScope === 'page' ? 'page' : 'site', canKeep: !tab.incognito && canHaveRules(tab.url || '') };
  await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [0] }, files: PAGE_TOOLS_FILES });
  await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [0] }, func: startPageTools, args: [{ ...hiding, ...options, ...pageDirection() }] });
}
// What the page shows on screen, as a PNG data: URL (the tab must be the one its window shows).
const captureTab = (tab) => chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
/**
 * A page tool on `tab` (the one on screen): 'qr', 'live-reload', 'site-data', 'page-errors', 'broken-links' and
 * 'url-parameters' open the switcher's dialog; 'environments' too while the switcher is open, else it shows in the page
 * (environmentsInPage); 'scan' looks
 * for QR codes; 'responsive' opens Responsive views of the page; 'color', 'inspect', 'measure', 'screenshot', 'hide', 'edit',
 * 'outline' and 'layout' start in the page; 'sticky-notes' adds a note to it, 'sticky-notes-hide' puts its notes away or
 * shows them again; 'draw' starts drawing on it (or stops); 'accessibility' checks it (or stops); 'form-filler' opens the Form filler
 * (or closes it), or does `formCommand` (formFillerCommand's); 'site-code' opens Site CSS & JS (or closes it); 'request-rules' opens
 * Request rules for the page's tab. `say`: a note on the page when it can't be done.
 */
async function pageTool(tab, tool, say, formCommand = {}) {
  if (tool === 'environments') return environmentsInPage(tab, say);
  if (SWITCHER_PAGE_TOOLS.includes(tool)) { trigger(0, tab, 'icon', false, false, '', tool); return null; }
  if (tool === 'scan') return scanForCodes(tab, say);
  if (tool === 'sticky-notes') return stickyNotesInPage(tab, say, { action: 'add' });
  if (tool === 'sticky-notes-hide') return stickyNotesInPage(tab, say, { action: 'toggle' });
  if (tool === 'draw') return drawInPage(tab, say);
  if (tool === 'accessibility') return accessibilityInPage(tab, say);
  if (tool === 'form-filler') return formFillerInPage(tab, say, formCommand);
  if (tool === 'site-code') return siteCodeInPage(tab, say);
  if (tool === 'request-rules') {
    if (!/^https?:/i.test(tab.url || '')) say(translate('pageToolsWebOnly'));
    else await openRequestRules(tab, tab.id).catch(() => say(translate('pageToolsCantRun')));
    return null;
  }
  if (tool === 'responsive') {
    if (!isResponsiveUrl(tab.url)) say(translate('pageToolsWebOnly'));
    else await openResponsiveViews(tab).catch(() => say(translate('pageToolsCantRun')));
    return null;
  }
  await runPageTools(tab, { tool, texts: await pageToolTexts() }).catch(() => say(translate('pageToolsCantRun')));
  return null;
}
// The page tools that are the switcher's own dialogs (launch shows), and the ones that run in a page (page-tools.js).
const SWITCHER_PAGE_TOOLS = Object.freeze(['qr', 'live-reload', 'environments', 'site-data', 'page-errors', 'broken-links', 'url-parameters']);
const IN_PAGE_TOOLS = Object.freeze(['color', 'inspect', 'measure', 'screenshot', 'hide', 'edit', 'outline', 'layout']);

// ---------------------------------------------------------------- Switch environment in the page
// The switcher open (over this page, or in its window): its dialog shows there. Else environment-switcher.js shows the page's
// other addresses in the page itself; where it can't run (a page no extension may touch), the switcher opens on its dialog.
const ENVIRONMENT_FILES = Object.freeze(['utils/arrow-keys.js', 'utils/draggable.js', 'utils/page-tool-ui.js', 'environment-switcher.js']);
const ENVIRONMENT_KIND_TEXTS = () => ({
  local: translate('environmentLocal'), dev: translate('environmentDev'), test: translate('environmentTest'),
  staging: translate('environmentStaging'), preview: translate('environmentPreview'), production: translate('environmentProduction'),
});
/** Whether the switcher open somewhere showed its Switch environment dialog. */
async function environmentsInSwitcher() {
  if (!switcherMayBeOpen) return false;
  const ask = { type: MESSAGE.CYCLE, direction: 0, hold: false, show: 'environments' };
  const answers = await Promise.all([chrome.runtime.sendMessage(ask).catch(() => null), askBridged(ask).catch(() => null)]);
  return answers.some((response) => response && response.ok);
}
/** What environment-switcher.js shows for the page at `url`: its set's addresses ({ label, url, here, newTabLabel }) and its texts. */
async function environmentsSetup(url) {
  await loadLang();
  const match = matchEnvironment(url, await getEnvironments());
  const kinds = ENVIRONMENT_KIND_TEXTS();
  const items = match ? match.set.bases.map((base) => {
    const label = base.label || kinds[environmentKind(base.url)];
    return { label, url: addressAt(base, match.rest), here: base.id === match.base.id, newTabLabel: translate('environmentsNewTabAt', { name: label }) };
  }) : [];
  let name = '';
  if (match) { try { name = match.set.name || new URL(match.base.url).host; } catch {} }
  return {
    items,
    texts: {
      title: translate('pageToolEnvironments'), close: translate('actionClose'), move: translate('popupMove'), moveTip: translate('popupMoveTip'),
      intro: match ? translate('environmentsIntro', { name }) : '', here: translate('environmentsHere'), newTab: translate('environmentsNewTab'),
      keys: translate('environmentsKeys'), manage: translate('environmentsManage'), none: translate('environmentsInPageNone'),
    },
    ...pageDirection(),
  };
}
// (runs in the page) environment-switcher.js opens (or closes) with its setup.
function runEnvironmentSwitcher(setup) {
  const api = window.__tabazingEnvironmentSwitcher;
  if (!api || !api.alive()) return false;
  api.run(setup);
  return true;
}
/** The Switch environment page tool on `tab`: over the switcher when it is open, else in the page. */
async function environmentsInPage(tab) {
  if (await environmentsInSwitcher()) return null;
  const openInSwitcher = () => { trigger(0, tab, 'icon', false, false, '', 'environments'); return null; };
  if (!/^https?:/i.test(tab.url || '') || !INJECTABLE.test(tab.url || '')) return openInSwitcher(); // (it says why it can't)
  const target = { tabId: tab.id, frameIds: [0] };
  try {
    const setup = await environmentsSetup(tab.url);
    const ran = async () => ((await chrome.scripting.executeScript({ target, func: runEnvironmentSwitcher, args: [setup] })) || [])[0]?.result === true;
    if (await ran()) return null;
    await chrome.scripting.executeScript({ target, files: ENVIRONMENT_FILES });
    if (await ran()) return null;
  } catch { /* (a page that takes no scripts) */ }
  return openInSwitcher();
}
/** environment-switcher.js's page at another of its addresses (one of its set's, checked again here), in its tab or a new one next to it. */
async function openEnvironment(tab, url, newTab) {
  const match = matchEnvironment(tab.url || '', await getEnvironments());
  const base = match && match.set.bases.find((item) => addressAt(item, match.rest) === url);
  if (!base) return { ok: false };
  if (newTab) await chrome.tabs.create({ url, windowId: tab.windowId, index: tab.index + 1, active: true, openerTabId: tab.id });
  else if (base.id !== match.base.id) await chrome.tabs.update(tab.id, { url });
  return { ok: true };
}
/**
 * The QR codes in a picture of the page (`imageUrl`: its address, fetched and read whole) or else on screen (outlined where
 * they are), listed in the page to open or copy; a note when there is none.
 */
async function scanForCodes(tab, say, imageUrl = '') {
  let found = [], width = 0;
  if (typeof imageUrl === 'string' && /^(https?:|data:)/i.test(imageUrl)) {
    try {
      const response = await fetch(imageUrl);
      if (response.ok) found = (await detectCodes(await response.blob())).map(({ text }) => ({ text, corners: null }));
    } catch {}
  }
  if (!found.length) {
    try {
      const shot = await (await fetch(await captureTab(tab))).blob(), bitmap = await createImageBitmap(shot);
      width = bitmap.width;
      found = await detectCodes(bitmap);
      bitmap.close();
    } catch {}
  }
  await loadLang();
  if (!found.length) { say(translate('pageToolsNoCodes', { where: imageUrl ? 'image' : 'page' })); return null; }
  await runPageTools(tab, { tool: 'scan', results: found.slice(0, 20), width, texts: await pageToolTexts(found.length) }).catch(() => say(translate('pageToolsCantRun')));
  return null;
}
// "Edit image" (a picture's right-click menu, the media downloader's Edit): the photo editor opens next to the tab at once,
// while the picture is fetched as the page would (its cookies, as Referer), decoded (data:), or read by the page that made
// it (blob:, which only it can read); the editor then takes it (MESSAGE.PHOTO_EDITOR, utils/photo-editor/handoff.js).
const EDIT_PICTURE_MAX = 64 * 1024 * 1024;
function editPicture(url, tab, frameId = 0, name = '') {
  const fetchPicture = async () => {
    if (/^data:/i.test(url)) return dataUrlPicture(url, EDIT_PICTURE_MAX);
    if (/^blob:/i.test(url)) {
      const [injected] = await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [Number.isInteger(frameId) ? frameId : 0] }, func: readPageBlob, args: [url, EDIT_PICTURE_MAX] }).catch(() => []);
      const result = injected && injected.result;
      return result && typeof result.data === 'string' ? dataUrlPicture(result.data, EDIT_PICTURE_MAX) : { ok: false, tooLarge: !!(result && result.tooLarge) };
    }
    const fetched = await fetchPictureBytes(url, tab.url, EDIT_PICTURE_MAX);
    return fetched.ok ? { ok: true, blob: new Blob([fetched.bytes], { type: fetched.type }) } : fetched;
  };
  return sendToEditor(fetchPicture, { url, name, from: tab });
}
// (runs in the page: a blob: URL it made, as a data: URL)
async function readPageBlob(url, max) {
  try {
    const blob = await (await fetch(url)).blob();
    if (blob.size > max) return { tooLarge: true };
    return { data: await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(blob); }) };
  } catch {
    return null;
  }
}
// What the page tools ask for. From the switcher: start one on a tab ({ action: 'start', tool, tabId }; the Form filler with
// what to do: { command, invalid, setId }, formFillerCommand), the colours a page
// uses ({ action: 'palette', tabId }). From page-tools.js, about its own tab only: its screenshot ('capture'), the colour
// picked ('picked': kept with the recent ones, the switcher opens on it), a link found to open ('open': web links only), a
// screenshot to download ('save': a PNG, named after the site and the time).
async function pageToolsMessage(message, sender) {
  if (fromSwitcher(sender)) {
    const tab = Number.isInteger(message.tabId) ? await chrome.tabs.get(message.tabId).catch(() => null) : null;
    if (!tab || !INJECTABLE.test(tab.url || '')) return { ok: false };
    if (message.action === 'palette') {
      const [injected] = await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [0] }, func: pageColors }).catch(() => []);
      return { ok: !!injected, colors: Array.isArray(injected && injected.result) ? injected.result.slice(0, 2000) : [] };
    }
    if (message.action !== 'start' || !['qr', ...MENU_PAGE_TOOLS].includes(message.tool)) return { ok: false };
    // (a page no extension may touch, like the browser's web store: said by the switcher, which is still there)
    if ((message.tool === 'scan' || IN_PAGE_TOOLS.includes(message.tool)) && !(await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [0] }, files: PAGE_TOOLS_FILES }).then(() => true, () => false))) return { ok: false };
    if ((message.tool === 'sticky-notes' || message.tool === 'sticky-notes-hide') && !tab.incognito && !(canStick(tab) && await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [0] }, func: () => true }).then(() => true, () => false))) return { ok: false };
    if (message.tool === 'draw' && !(canDraw(tab) && await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [0] }, func: () => true }).then(() => true, () => false))) return { ok: false };
    if (message.tool === 'accessibility' && !(canCheckAccessibility(tab) && await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [0] }, func: () => true }).then(() => true, () => false))) return { ok: false };
    if (message.tool === 'site-code' && !(canHaveSiteCode(tab) && await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [0] }, func: () => true }).then(() => true, () => false))) return { ok: false };
    if (message.tool === 'form-filler' && !(canFillForms(tab) && await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [0] }, func: () => true }).then(() => true, () => false))) return { ok: false };
    if (message.tool === 'responsive' && !isResponsiveUrl(tab.url)) return { ok: false };
    if (message.tool === 'request-rules' && !/^https?:/i.test(tab.url || '')) return { ok: false };
    await loadLang();
    const say = (text) => pageToast(tab.id, text);
    setTimeout(() => pageTool(tab, message.tool, say, formFillerCommand(message)).catch(() => {}), PAGE_TOOLS_DELAY_MILLISECONDS);
    return { ok: true };
  }
  if (!fromContentScript(sender) || sender.frameId !== 0) return null;
  const tab = sender.tab;
  switch (message.action) {
    case 'capture': return tab.active ? { image: await captureTab(tab).catch(() => null) } : {};
    case 'picked': {
      if (typeof message.color !== 'string' || !/^#[0-9A-F]{6}$/i.test(message.color)) return null;
      const color = message.color.toUpperCase();
      // A colour picked in a private window isn't kept.
      if (!tab.incognito) {
        const stored = await chrome.storage.local.get(KEY.PICKED_COLORS).catch(() => ({}));
        await chrome.storage.local.set({ [KEY.PICKED_COLORS]: addRecentColor(Array.isArray(stored[KEY.PICKED_COLORS]) ? stored[KEY.PICKED_COLORS] : [], color) }).catch(() => {});
      }
      trigger(0, tab, 'icon', false, false, '', 'color:' + color.slice(1));
      return { ok: true };
    }
    case 'open':
      if (!isWebLink(message.url)) return null;
      await chrome.tabs.create({ url: message.url, windowId: tab.windowId, index: tab.index + 1, openerTabId: tab.id, active: true });
      return { ok: true };
    case 'save': return { ok: await saveScreenshot(tab, message.image) };
    case 'hidden-list': {
      // (the rules that apply to the page: Show all again brings their elements back too)
      if (tab.incognito) return { rules: [] };
      const rules = hiddenRulesForUrl((await getHiddenElements()).rules, tab.url || '').filter((rule) => rule.enabled);
      return { rules: rules.map(({ id, selector }) => ({ id, selector })) };
    }
    case 'hidden-save': {
      if (tab.incognito || typeof message.selector !== 'string') return { ok: false };
      const rule = await saveHidden({ scope: message.scope === 'page' ? 'page' : 'site', url: tab.url || '', selector: message.selector, label: message.label });
      if (rule) await syncSiteCode().catch(() => {});
      return rule ? { ok: true, id: rule.id } : { ok: false };
    }
    case 'hidden-remove': {
      const ids = Array.isArray(message.ids) ? message.ids.filter((id) => typeof id === 'string').slice(0, LIMITS.HIDDEN_ELEMENTS_MAX) : [];
      // (only rules for this page: a page can't take away another site's)
      const own = new Set(hiddenRulesForUrl((await getHiddenElements()).rules, tab.url || '').map((rule) => rule.id));
      const removed = await removeHidden(ids.filter((id) => own.has(id)));
      if (removed) await syncSiteCode().catch(() => {});
      return { ok: true, removed };
    }
    case 'hidden-settings': {
      const change = {};
      if (typeof message.keepHidden === 'boolean') change.keepHidden = message.keepHidden;
      if (message.hideScope === 'site' || message.hideScope === 'page') change.hideScope = message.hideScope;
      if (Object.keys(change).length) await updatePreferences(change).catch(() => {});
      return { ok: true };
    }
    case 'environment-open':
      if (typeof message.url !== 'string') return { ok: false };
      return openEnvironment(tab, message.url, message.newTab === true).catch(() => ({ ok: false }));
    case 'environments-manage':
      trigger(0, tab, 'icon', false, false, '', 'environments');
      return { ok: true };
    default: return null;
  }
}
// ---------------------------------------------------------------- live reload
/** What live-reload.js shows on the page, in its language ($SECONDS$: the seconds left, filled in there). */
async function liveReloadTexts() {
  await loadLang();
  return {
    texts: { starting: translate('liveReloadStarting'), watching: translate('liveReloadWatching'), every: translate('liveReloadCountdown', { seconds: '$SECONDS$' }),
      unreadable: translate('liveReloadUnreadable'), stop: translate('liveReloadStop') },
    ...pageDirection(),
  };
}
// Live reload: from the switcher, on a tab ({ action: 'start', tabId, mode, seconds }), off ({ action: 'stop', tabIds }: none, all
// of them), which tabs have it ({ action: 'list' }); from live-reload.js, its own tab off ({ action: 'stop' }).
async function liveReloadMessage(message, sender) {
  if (fromSwitcher(sender)) {
    switch (message.action) {
      case 'start': {
        const tab = Number.isInteger(message.tabId) ? await chrome.tabs.get(message.tabId).catch(() => null) : null;
        if (!tab) return { ok: false };
        return { ok: await startLiveReload(tab, { mode: message.mode, seconds: message.seconds }, liveReloadTexts) };
      }
      case 'stop': return { ok: true, count: await stopLiveReload(Array.isArray(message.tabIds) ? message.tabIds.filter(Number.isInteger) : null) };
      case 'list': return { reloads: await readLiveReloads() };
      default: return null;
    }
  }
  if (fromContentScript(sender) && sender.frameId === 0 && message.action === 'stop') return { ok: true, count: await stopLiveReload([sender.tab.id]) };
  return null;
}
const SCREENSHOT_MAX_LENGTH = 48 * 1024 * 1024; // a data: URL's characters (an 8K screen's PNG is well under)
/** A screenshot's file name: screenshot-site.test-2026-12-02-153045.png (the time where you are). */
function screenshotName(url, date = new Date()) {
  let site = '';
  try { site = new URL(url).hostname.replace(/^www\./, '').replace(/[^a-z0-9.-]/gi, ''); } catch {}
  const two = (value) => String(value).padStart(2, '0');
  const time = `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}-${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}`;
  return ['screenshot', site, time].filter(Boolean).join('-') + '.png';
}
// A page tool's screenshot (a PNG data: URL), downloaded as the browser downloads (Firefox takes it as a file of its own).
async function saveScreenshot(tab, image) {
  if (typeof image !== 'string' || image.length > SCREENSHOT_MAX_LENGTH || !/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(image)) return false;
  let url = image;
  if (IS_FIREFOX && typeof URL.createObjectURL === 'function') {
    try { url = URL.createObjectURL(await (await fetch(image)).blob()); } catch { return false; }
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  try {
    await downloadNamed({ url, filename: screenshotName(tab.url), conflictAction: 'uniquify', ...(IS_FIREFOX && tab.incognito ? { incognito: true } : {}) });
    return true;
  } catch { return false; }
}
const isWebLink = (url) => typeof url === 'string' && /^https?:\/\//i.test(url) && url.length <= LAUNCH_LINK_MAX;
// "Copy title and link (Markdown)": copied in the page, by hotkey.js, as Alt+Shift+C does (only the page has the clipboard):
// in the frame right-clicked in, else in the page itself.
async function copyFromPage(tab, frameId) {
  const text = markdownLink(tab);
  let copied = false;
  for (const frame of Number.isInteger(frameId) && frameId > 0 ? [frameId, 0] : [0]) {
    const [injection] = await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [frame] }, func: copyInPage, args: [text] }).catch(() => []);
    if ((copied = !!injection && injection.result === true)) break;
  }
  pageToast(tab.id, copied ? translate('pageToastCopied') : translate('copyFailed'));
  return null;
}
// Runs in the page (the frame's isolated world, where hotkey.js is): resolves to whether it copied.
function copyInPage(text) {
  const hotkey = window.__tabazingHotkey;
  return hotkey && typeof hotkey.copy === 'function' ? hotkey.copy(text) : false;
}
// On a link: "Add link to workspace" ▸ a workspace: the page it leads to is one of its tabs (closed until it is opened).
async function addLinkToWorkspace(tab, workspace, url, title) {
  if (!isMemberUrl(url)) { pageToast(tab.id, translate('pageToastCantAddLink')); return null; }
  const answer = await workspaceAction({ action: 'add', id: workspace.id, pages: [{ url, title }] }, currentPreferences);
  if (answer.ok) pageToast(tab.id, addedText(answer, workspace));
  return null;
}
// "Open link in workspace" ▸ a workspace: the page it leads to becomes one of its tabs, opens in its window (or in this one)
// and is shown: you are in that workspace then (the one you were in is the one before it). Open already: that tab is shown.
async function openLinkInWorkspace(tab, workspace, url, title) {
  if (!isMemberUrl(url)) { pageToast(tab.id, translate('pageToastCantAddLink')); return null; }
  const added = await workspaceAction({ action: 'add', id: workspace.id, pages: [{ url, title }] }, currentPreferences);
  if (!added.ok) return null;
  const member = memberOf((await getWorkspaces()).list.find((x) => x.id === workspace.id), url);
  if (!member) { pageToast(tab.id, translate('pageToastWorkspaceFull', { name: workspace.name })); return null; }
  const opened = await workspaceAction({ action: 'open-members', id: workspace.id, memberIds: [member.id], sourceTabId: tab.id }, currentPreferences);
  if (opened.ok && opened.opened) {
    await useWorkspace(workspace.id);
    pageToastSoon(opened.tabId, translate('pageToastOpenedInWorkspace', { name: workspace.name }));
    return null;
  }
  // Its tab is open: the one bound to it, else one at its address.
  const [bindings, tabs] = await Promise.all([getWorkspaceTabs().catch(() => ({})), chrome.tabs.query({ windowType: 'normal' })]);
  const open = tabs.find((x) => bindings[x.id] && bindings[x.id][workspace.id] === member.id) || tabs.find((x) => !x.incognito && normalizeUrl(x.url || x.pendingUrl) === normalizeUrl(url));
  if (!open) return null;
  await chrome.tabs.update(open.id, { active: true });
  await chrome.windows.update(open.windowId, { focused: true }).catch(() => {});
  await useWorkspace(workspace.id);
  pageToast(open.id, translate('pageToastAlreadyInWorkspace', { name: workspace.name }));
  return null;
}

// ---------------------------------------------------------------- related tabs
// The open tabs whose text names this tab's pull request, work item or issue ("#4567", "AB#4567", "SHOP-12", "!42"),
// and those this tab's text names, as their own address says what they are (utils/sites.js): for the switcher's
// "Related tabs" (with where each was opened from, which it knows itself).
const referenceIn = (text) => {
  const found = new Set();
  for (const match of String(text || '').matchAll(/(?:\bAB)?#(\d{1,9})\b|!(\d{1,9})\b|\b(?:pull request|PR|build|release)\s+(\d{1,9})\b|\b([A-Z][A-Z0-9_]{1,19}-\d{1,9})\b/gi)) found.add((match[1] || match[2] || match[3] || match[4]).toUpperCase());
  return found;
};
async function relatedTabs(tabId) {
  await readPageTexts();
  const tabs = await chrome.tabs.query({ windowType: 'normal' });
  const tab = tabs.find((x) => x.id === tabId);
  if (!tab) return [];
  const own = siteInfo(tab.url), named = referenceIn((pageTexts.get(tabId) || {}).text);
  const out = [];
  for (const other of tabs) {
    if (other.id === tabId) continue;
    const info = siteInfo(other.url);
    if (info && info.id && named.has(info.id.toUpperCase())) out.push({ tabId: other.id, why: 'named' });
    else if (own && own.id && referenceIn((pageTexts.get(other.id) || {}).text).has(own.id.toUpperCase())) out.push({ tabId: other.id, why: 'names' });
  }
  return out;
}
wakeSnoozed();

// No READY in time. A page that was still loading may have replaced the document the overlay went
// into: then it goes into the new one (a fresh launch token; the old one may have been used). One that
// is just slow gets one more moment. After that, or if the page can't take it, the popup window.
const WATCH_FIRST_MILLISECONDS = 1000;
function armWatchdog(token, tabId, browserWindow, launchContext, tries = 0) {
  disarmWatchdog();
  watchdog = {
    token,
    timer: setTimeout(async () => {
      if (!watchdog || watchdog.token !== token) return;
      if (tries < 2) {
        const [scriptResult] = await chrome.scripting.executeScript({ target: { tabId }, func: () => !!(window.__tabazingOverlay && window.__tabazingOverlay.active), injectImmediately: true }).catch(() => []);
        if (!watchdog || watchdog.token !== token) return; // READY came meanwhile
        if (scriptResult && scriptResult.result === false) {
          try {
            const fresh = await storeLaunch({ ...launchContext, mode: 'overlay' });
            armWatchdog(fresh, tabId, browserWindow, launchContext, tries + 1);
            await injectInto(tabId, fresh, launchContext.hold);
            return;
          } catch { /* the page can't take it now: popup below */ }
        } else if (scriptResult && scriptResult.result === true && tries === 0) {
          return armWatchdog(token, tabId, browserWindow, launchContext, tries + 1);
        }
      }
      if (!watchdog) return;
      watchdog = null;
      await dropOverlay(tabId);
      await clearOverlayTab();
      opening = null;
      await openPopupWindow(browserWindow, await storeLaunch({ ...launchContext, mode: 'window' })).catch(() => {});
    }, tries ? LIMITS.OVERLAY_WATCHDOG_MILLISECONDS : WATCH_FIRST_MILLISECONDS),
  };
}

function disarmWatchdog() {
  if (watchdog) clearTimeout(watchdog.timer);
  watchdog = null;
}

// The popup covers the window it was opened from, as the overlay would: same bounds, or maximized
// when that one is maximized or fullscreen (Chrome takes no bounds together with a state). A small source
// window (a narrow, snapped or app window) would give a cramped Windowful tabs, barely wider than the command
// palette: the popup is then at least POPUP_MIN_WIDTH x POPUP_MIN_HEIGHT, centred on that window.
const POPUP_MIN_WIDTH = 1000, POPUP_MIN_HEIGHT = 680;
async function openPopupWindow(windowRead, token) {
  const browserWindow = await windowRead; // (the window itself, or the browser's answer on its way)
  const url = SWITCHER_URL + '?t=' + token;
  try {
    if (browserWindow.state === 'maximized' || browserWindow.state === 'fullscreen') {
      await chrome.windows.create({ url, type: 'popup', focused: true, state: 'maximized' });
      return;
    }
    const sourceWidth = browserWindow.width || 1280, sourceHeight = browserWindow.height || 800;
    const width = Math.max(POPUP_MIN_WIDTH, sourceWidth), height = Math.max(POPUP_MIN_HEIGHT, sourceHeight);
    await chrome.windows.create({
      url, type: 'popup', focused: true,
      width: Math.round(width), height: Math.round(height),
      // Grown past the source window: centred on it (Chrome refuses bounds far off-screen: see below).
      left: Math.round((browserWindow.left || 0) - (width - sourceWidth) / 2), top: Math.round(Math.max(0, (browserWindow.top || 0) - (height - sourceHeight) / 2)),
    });
  } catch {
    // Bounds rejected (window partly off-screen, odd multi-monitor layout):
    // let Chrome place it.
    await chrome.windows.create({ url, type: 'popup', focused: true });
  }
}

// ------------------------------------------------------------ closing the switcher
// Windows treats Alt+Esc as "send this window to the back", so pressing Esc
// while still holding Alt made Chrome look minimised. After a cancel we put
// the window back in front (and un-minimise it if needed).
async function restoreWindow(windowId, state) {
  try {
    const browserWindow = await chrome.windows.get(windowId);
    if (browserWindow.state === 'minimized') {
      await chrome.windows.update(windowId, { state: WINDOW_STATES.includes(state) ? state : 'normal' });
    }
    await chrome.windows.update(windowId, { focused: true });
  } catch {}
}

// ------------------------------------------------------------ first-run flyout
// Right after a fresh install a small card on the page says "Press Alt+Q". Pages
// extensions can't touch (the Web Store, chrome://) can't show it, so it is offered
// again on the next ordinary page the user loads, for a short while. It goes away
// when dismissed, after 20 s, or as soon as the switcher has been opened once.
let flyoutOver = false; // once true it stays true for this worker: no storage read per page load
async function offerFlyout(tab) {
  try {
    if (flyoutOver || !tab || !INJECTABLE.test(tab.url || '') || tab.incognito) return;
    const onboardState = await getOnboard();
    if (!onboardState.at || onboardState.flyout || onboardState.tour || Date.now() - onboardState.at > LIMITS.FLYOUT_WINDOW_MILLISECONDS) { if (onboardState.at) flyoutOver = true; return; }
    await loadLang();
    await chrome.scripting.executeScript({
      target: { tabId: tab.id }, func: injectFlyout,
      args: [MESSAGE.FLYOUT_DONE, LIMITS.FLYOUT_SHOW_MILLISECONDS, { title: translate('flyoutTitle'), body: translate('flyoutBody', { key: '$KEY$' }), subtitle: translate('flyoutSubtitle'), close: translate('dismiss'), ...pageDirection() }],
    });
  } catch {}
}

// Runs inside the page (isolated world). A closed shadow root keeps the page's CSS out and
// its scripts away from our nodes; text is set with textContent only.
function injectFlyout(doneType, showMilliseconds, text) {
  if (window.__tabazingFlyout) return;
  const isMac = /mac/i.test((navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '');
  const host = document.createElement('div');
  host.dataset.testid = 'flyout-host';
  host.style.cssText = 'all:initial;position:fixed;top:16px;z-index:2147483646;' + (text.dir === 'rtl' ? 'left:16px' : 'right:16px');
  const root = host.attachShadow({ mode: 'closed' });
  // A card in the switcher's look (today's Material UI, dark), the same on every page.
  const css = `
    .c{position:relative;font:400 14px/1.43 Roboto,"Segoe UI",system-ui,-apple-system,sans-serif;color:#f2f4f8;background:#151b25;border:1px solid #242c39;
       width:300px;padding:18px 18px 16px;border-radius:14px;box-shadow:0 4px 10px rgba(0,0,0,.35),0 14px 36px rgba(0,0,0,.55);
       animation:in .25s cubic-bezier(.05,.7,.1,1) both}
    @keyframes in{from{transform:translateY(-12px);opacity:0}to{transform:none;opacity:1}}
    .t{font-weight:600;font-size:16px;line-height:24px;margin-block:0 6px;margin-inline:0 32px}.p{margin:0 0 10px;color:#a2acbd}
    kbd{font:500 12px ui-monospace,Consolas,monospace;background:#7DD3FC;color:#0b2733;border:1px solid #4f9fc2;border-bottom-width:2px;border-radius:5px;padding:1px 6px}
    .s{font-size:12px;color:#8d98ab;margin:0}
    button{position:absolute;top:10px;inset-inline-end:10px;width:32px;height:32px;border:0;border-radius:8px;background:none;font-size:18px;line-height:1;cursor:pointer;color:#a2acbd}
    button:hover{background:rgba(162,172,189,.1);color:#f2f4f8}
    button:focus-visible{outline:3px solid rgba(125,211,252,.5);outline-offset:2px}`;
  // A constructable stylesheet is not blocked by a page's Content-Security-Policy (an inline <style> can be).
  try { const sheet = new CSSStyleSheet(); sheet.replaceSync(css); root.adoptedStyleSheets = [sheet]; }
  catch { const style = document.createElement('style'); style.textContent = css; root.append(style); }
  const box = document.createElement('div'); box.className = 'c'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', text.title); box.dataset.testid = 'flyout';
  box.dir = text.dir || 'ltr'; box.lang = text.lang || ''; // (all:initial on the host resets the page's direction)
  const titleParagraph = document.createElement('p'); titleParagraph.className = 't'; titleParagraph.textContent = text.title; titleParagraph.dataset.testid = 'flyout-title';
  const bodyParagraph = document.createElement('p'); bodyParagraph.className = 'p'; bodyParagraph.dataset.testid = 'flyout-body';
  const keyElement = document.createElement('kbd'); keyElement.textContent = isMac ? 'Option+Q' : 'Alt+Q'; keyElement.dataset.testid = 'flyout-key';
  const [before, after] = text.body.split('$KEY$');
  bodyParagraph.append(before || '', keyElement, after || '');
  const subtitleParagraph = document.createElement('p'); subtitleParagraph.className = 's'; subtitleParagraph.textContent = text.subtitle; subtitleParagraph.dataset.testid = 'flyout-subtitle';
  const x = document.createElement('button'); x.type = 'button'; x.setAttribute('aria-label', text.close); x.textContent = '\u00d7'; x.dataset.testid = 'flyout-close';
  box.append(titleParagraph, bodyParagraph, subtitleParagraph, x); root.append(box);
  const done = () => {
    clearTimeout(timer); host.remove(); delete window.__tabazingFlyout;
    chrome.runtime.sendMessage({ type: doneType }).catch(() => {});
  };
  x.addEventListener('click', done);
  // Left alone, it goes (and is offered again on the next page); not while the pointer or the keyboard
  // focus is on it. Esc dismisses it, like the ×.
  const expire = () => { host.remove(); delete window.__tabazingFlyout; };
  let timer = setTimeout(expire, showMilliseconds);
  const hold = () => clearTimeout(timer);
  const release = () => { clearTimeout(timer); if (!box.matches(':hover') && !box.contains(root.activeElement)) timer = setTimeout(expire, showMilliseconds); };
  box.addEventListener('mouseenter', hold); box.addEventListener('focusin', hold);
  box.addEventListener('mouseleave', release); box.addEventListener('focusout', () => setTimeout(release, 0));
  box.addEventListener('keydown', (event) => { if (event.key === 'Escape') { event.stopPropagation(); done(); } });
  window.__tabazingFlyout = { host };
  (document.body || document.documentElement).append(host);
}

// --------------------------------------------------------------- entry points
// ---------------------------------------------------------------- text snippets (utils/snippets.js)
// snippets.js, on every page, says when an abbreviation was typed (expand) or Alt+Shift+Space pressed in a field (picker);
// snippet-insert.js, injected into that frame when wanted, asks for the fill-ins, puts the snippet in and shows the picker.
// The "Insert a snippet" shortcut and the right-click menus come here; so does a snippet chosen in the command palette,
// which goes into the field the switcher covered once it has closed (MESSAGE.CLOSED).
const SNIPPET_REPEAT_MILLISECONDS = 400;      // the shortcut and the page both seeing one press: one picker
const SNIPPET_PENDING_MILLISECONDS = 1500;    // a snippet chosen in the palette waits this long for the switcher to close
const SNIPPET_AFTER_CLOSE_MILLISECONDS = 60;  // ...and this long after, for the page to have its focus back
const SNIPPET_PREVIEW_LENGTH = 1500;          // of each snippet's text the picker gets (its preview and search)
let snippetPickerShown = { tabId: null, at: 0 };
let snippetPending = null; // { tabId, frameId, id, timer }: chosen in the palette, for the field under the switcher
let menuSnippetList = null; // what the "Insert snippet" menu lists, as last read (null: read again when next needed)

function menuSnippets() {
  return (menuSnippetList ||= readAgainOnFailure(getSnippets().then(({ list }) => topSnippets(list).map(({ id, name, abbreviation }) => ({ id, name, abbreviation }))), () => { menuSnippetList = null; }, []));
}
// What the picker and the form say, and in which colours and direction.
async function snippetLook() {
  const [preferences] = await Promise.all([Promise.resolve().then(currentPreferences).catch(() => ({})), loadLang()]);
  const accent = isAccent(preferences.accent) ? preferences.accent : DEFAULT_ACCENT;
  return {
    texts: {
      title: translate('snippetPickerTitle'), search: translate('snippetPickerSearch'), empty: translate('snippetPickerEmpty'), noMatches: translate('snippetPickerNoMatches'),
      manage: translate('snippetPickerManage'), hint: translate('snippetPickerHint'), insert: translate('snippetFormInsert'), cancel: translate('cancel'),
      choose: translate('snippetFormChoose'), clipboard: translate('snippetClipboardHint'),
    },
    accent, ink: isLightAccent(accent) ? '#1B2A4A' : '#FFFFFF', dir: isRtl() ? 'rtl' : 'ltr',
  };
}
// A snippet as snippet-insert.js puts it in: what is known here filled in (the page's address and title, dates), the rest
// (fill-ins, the clipboard, the selection) there.
async function snippetJob(tab, snippet) {
  const { parts, fields } = expandSnippet(snippet.body, { url: tab.url || '', title: tab.title || '', locale: uiLang() });
  const clipboard = parts.some((part) => part && part.kind === 'clipboard') && (await chrome.permissions.contains({ permissions: ['clipboardRead'] }).catch(() => false)) === true;
  return { parts, fields, name: snippet.name, clipboard };
}
// Put snippet-insert.js in this frame and call its run or picker: resolves to what it said ('inserted', 'form', 'changed',
// 'no-field', 'picker'), null when the frame couldn't take it.
async function callSnippetInsert(tabId, frameId, call, job) {
  const target = { tabId, frameIds: [Number.isInteger(frameId) && frameId >= 0 ? frameId : 0] };
  await chrome.scripting.executeScript({ target, files: ['utils/page-tool-ui.js', 'snippet-insert.js'] });
  const [injection] = await chrome.scripting.executeScript({ target, func: snippetInsertInPage, args: [call, job] });
  return injection ? injection.result : null;
}
// Runs in the page (the frame's isolated world, where snippet-insert.js has just been put).
function snippetInsertInPage(call, job) {
  const insert = window.__windowfulSnippetInsert;
  return insert && typeof insert[call] === 'function' ? insert[call](job) : 'no-field';
}
async function runSnippet(tab, frameId, snippet, extra) {
  const [look, job] = await Promise.all([snippetLook(), snippetJob(tab, snippet)]);
  const status = await callSnippetInsert(tab.id, frameId, 'run', { ...job, ...look, ...extra }).catch(() => null);
  if (status === 'inserted' || status === 'form') recordSnippetUse(snippet.id).catch(() => {});
  return status;
}
async function insertSnippet(tab, frameId, id, claimed) {
  const { list } = await getSnippets();
  const snippet = list.find((item) => item.id === id);
  if (!snippet) return null;
  const status = await runSnippet(tab, frameId, snippet, { claimed });
  if (status === 'no-field') { await loadLang(); pageToast(tab.id, translate('pageToastSnippetNoField')); }
  return status;
}
// An abbreviation typed in a field (snippets.js): the snippet it stands for in its place, unless expanding is off (there).
async function expandInPage(tab, frameId, url, abbreviation, after) {
  const { list, settings } = await getSnippets();
  let host = '';
  try { host = new URL(url).host; } catch {}
  if (!settings.expand || isSiteOff(host, settings.sitesOff)) return null;
  const snippet = list.find((item) => item.abbreviation === abbreviation);
  return snippet ? runSnippet(tab, frameId, snippet, { remove: abbreviation, after, claimed: true }) : null;
}
// The picker of the snippets, at the caret of the field in this frame; the most used first.
async function showSnippetPicker(tab, frameId, claimed) {
  const now = Date.now();
  if (snippetPickerShown.tabId === tab.id && within(now - snippetPickerShown.at, SNIPPET_REPEAT_MILLISECONDS)) return null;
  snippetPickerShown = { tabId: tab.id, at: now };
  const [{ list }, look] = await Promise.all([getSnippets(), snippetLook()]);
  const snippets = topSnippets(list, list.length).map(({ id, name, abbreviation, folder, body }) => ({ id, name, abbreviation, folder, body: body.slice(0, SNIPPET_PREVIEW_LENGTH) }));
  const status = await callSnippetInsert(tab.id, frameId, 'picker', { snippets, claimed, ...look }).catch(() => null);
  if (status !== 'picker') pageToast(tab.id, translate('pageToastSnippetNoField'));
  return status;
}
// The frame of this tab whose field a snippet goes into (snippets.js claim): the one with the focus, else the one whose
// field had it last. Null when no frame has a field.
async function claimSnippetFrame(tabId) {
  const results = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: claimSnippetField }).catch(() => []);
  let best = null;
  for (const result of results || []) {
    const claim = result && result.result;
    if (!claim || typeof claim !== 'object' || !Number.isInteger(result.frameId)) continue;
    const focused = claim.focused === true, at = Number(claim.at) || 0;
    if (!best || (focused && !best.focused) || (focused === best.focused && at > best.at)) best = { frameId: result.frameId, focused, at };
  }
  return best;
}
// Runs in the page (each frame's isolated world, where snippets.js is).
function claimSnippetField() {
  const snippets = window.__windowfulSnippets;
  return snippets && typeof snippets.claim === 'function' ? snippets.claim() : null;
}
// The "Insert a snippet" shortcut: the picker in the field being typed in.
async function snippetPickerFromKey(tab) {
  if (!tab || !Number.isInteger(tab.id) || ownPage(tab.url)) return null;
  const frame = await claimSnippetFrame(tab.id);
  if (frame) return showSnippetPicker(tab, frame.frameId, true);
  await loadLang();
  pageToast(tab.id, translate('pageToastSnippetNoField'));
  return null;
}
// Right-click in a field: "Insert snippet" ▸ one of them, or "More snippets…" (the picker).
const snippetFromMenu = (tab, frameId, id) => insertSnippet(tab, frameId, id, false);
const snippetPickerFromMenu = (tab, frameId) => showSnippetPicker(tab, frameId, false);
// Right-click on a selection: "Save selection as a snippet" (the selected text of the field, else of the page), then the
// switcher's Snippets dialog shows it, to name it and give it an abbreviation.
async function saveSnippetFromPage(tab, info, shown) {
  const frameId = Number.isInteger(info.frameId) && info.frameId >= 0 ? info.frameId : 0;
  const [injection] = await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [frameId] }, func: selectedPageText }).catch(() => []);
  const picked = injection && typeof injection.result === 'string' ? injection.result : '';
  const text = picked.trim() ? picked : typeof info.selectionText === 'string' ? info.selectionText : '';
  const { id, full } = await addSnippetOf(text);
  if (full) { pageToast(shown.id, translate('pageToastSnippetsFull')); return null; }
  if (id) trigger(0, shown, 'icon', false, false, '', 'snippets:' + id);
  return null;
}
// A snippet of the text (named by its first line): { id }, { full: true } when there are as many as can be, {} for no text.
async function addSnippetOf(raw) {
  const text = raw.slice(0, SNIPPET_LIMITS.BODY);
  if (!text.trim()) return {};
  const id = newSnippetId();
  let saved = false;
  await updateSnippets((data) => {
    if (data.list.length >= SNIPPET_LIMITS.MAX) return;
    data.list.push({ id, name: text.trim().split('\n')[0].slice(0, 60), abbreviation: '', body: text, folder: '', uses: 0, used: 0, t: Date.now() });
    saved = true;
  });
  return saved ? { id } : { full: true };
}
// Runs in the page: the text selected in its field (whose own selection the page's isn't), else in the page.
function selectedPageText() {
  let element = document.activeElement;
  while (element && element.shadowRoot && element.shadowRoot.activeElement) element = element.shadowRoot.activeElement;
  try {
    if (element && (element.tagName === 'TEXTAREA' || element.tagName === 'INPUT') && element.selectionStart !== element.selectionEnd) return element.value.slice(element.selectionStart, element.selectionEnd);
  } catch {}
  return String(window.getSelection() || '');
}
// A snippet chosen in the command palette: true when it is to go into the field the switcher covers (put in as the switcher
// closes), false when there is none (the switcher copies it instead).
async function snippetFromPalette(tabId, id) {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab || ownPage(tab.url)) return false;
  const frame = await claimSnippetFrame(tabId);
  if (!frame) return false;
  if (snippetPending) clearTimeout(snippetPending.timer);
  snippetPending = { tabId, frameId: frame.frameId, id, timer: setTimeout(snippetSwitcherClosed, SNIPPET_PENDING_MILLISECONDS) };
  return true;
}
function snippetSwitcherClosed() {
  const pending = snippetPending;
  if (!pending) return;
  snippetPending = null;
  clearTimeout(pending.timer);
  setTimeout(async () => {
    const tab = await chrome.tabs.get(pending.tabId).catch(() => null);
    if (tab) await insertSnippet(tab, pending.frameId, pending.id, true).catch(() => {});
  }, SNIPPET_AFTER_CLOSE_MILLISECONDS);
}
// MESSAGE.SNIPPET: from a page (snippets.js, snippet-insert.js), or the switcher's palette.
function snippetMessage(message, sender, respond) {
  const { action } = message;
  if (fromContentScript(sender)) {
    const frameId = Number.isInteger(sender.frameId) ? sender.frameId : 0;
    if (action === 'expand' && typeof message.abbreviation === 'string' && message.abbreviation && message.abbreviation.length <= SNIPPET_LIMITS.ABBREVIATION) {
      expandInPage(sender.tab, frameId, sender.url || sender.tab.url || '', message.abbreviation, message.after === ' ' ? ' ' : '').catch(() => {});
    } else if (action === 'picker') showSnippetPicker(sender.tab, frameId, true).catch(() => {});
    else if (action === 'insert' && isSnippetId(message.id)) insertSnippet(sender.tab, frameId, message.id, false).catch(() => {});
    else if (action === 'manage') trigger(0, sender.tab, 'icon', false, false, '', 'snippets');
    return undefined;
  }
  if (fromSwitcher(sender) && action === 'palette' && isSnippetId(message.id) && Number.isInteger(message.tabId)) {
    snippetFromPalette(message.tabId, message.id).then((insert) => respond({ insert }), () => respond({ insert: false }));
    return true;
  }
  return undefined;
}

// MV3 note: this worker is not persistent; Chrome stops it when idle and starts it again for
// an event. Keep every listener registered at the top level, synchronously (nothing awaited
// before it), or the event that woke the worker can be missed. If a user reports "Alt+Q
// does nothing until I click the toolbar icon": (1) is the shortcut assigned? (checkShortcut
// logs a warning, and chrome://extensions/shortcuts shows it); (2) managed browsers can
// restrict extension shortcuts by policy; (3) hotkey.js is the fallback and retries once
// (see send() there). A keep-alive alarm would need the `alarms` permission: last resort.
chrome.commands.onCommand.addListener((command, tab) => {
  // Alt+Q / Alt+W step through the cards as shown, from the current tab: Q back (-1), W forward (+1).
  if (command === 'open-switcher') trigger(-1, tab, 'key', true);              // Alt+Q: the card before the current one
  else if (command === 'open-switcher-reverse') trigger(1, tab, 'key', true);  // Alt+W: the card after it
  else if (command === 'open-switcher-stay') trigger(0, tab);                // Alt+E: open and stay open
  else if (command === 'open-palette') trigger(0, tab, 'key', false, true);  // Alt+R: the command palette
  else if (command === 'highlight-selection' || command === 'highlights-panel') {
    // (no key of their own until one is set at chrome://extensions/shortcuts: Alt+Shift+H and L do it on pages, highlight-hook.js)
    Promise.resolve(tab || menuTab()).then((shown) => highlightInPage(shown, command === 'highlights-panel' ? 'panel' : 'highlight')).catch(() => {});
  }
  else if (command === 'toggle-picture-in-picture') pictureInPictureShortcut(tab).catch(() => {}); // (no key until you give it one)
  else if (command === 'insert-snippet') snippetPickerFromKey(tab).catch(() => {}); // (no key of its own until one is set)
});

chrome.action.onClicked.addListener((tab) => trigger(1, tab, 'icon'));

async function captureOne(tabId, reopenTab) {
  const sweptCount = await runSweep({ only: [tabId], force: true, quiet: true });
  await reopenOver(reopenTab);
  return { ok: sweptCount > 0 };
}
// Open the switcher again over a tab (after Windowful tabs had to step aside to take screenshots).
async function reopenOver(tabId) {
  if (tabId === null) return;
  try {
    const tab = await chrome.tabs.get(tabId);
    opening = null;
    await openSwitcher(1, tab, 'key', false, false, true); // (the note the switcher left says what it was showing)
  } catch {}
}

// ---------------------------------------------------------------- searching inside pages
// The text each open tab showed (hotkey.js reads it in the page: a moment after it loads, and as you leave the tab), for
// the switcher's search (MESSAGE.FIND_TEXT). Kept in this worker's memory and in storage.session, which a worker started
// again reads back: never on disk, gone when the browser closes, when the tab closes, and when Settings turns it off.
const pageTexts = new Map(); // tabId -> { tabId, url, text, folded, t, bytes }
const encoder = new TextEncoder();
const textBytes = (text) => encoder.encode(text).length;
let pageTextsRead = null;
function readPageTexts() {
  pageTextsRead ||= chrome.storage.session.get(null).then((stored) => {
    for (const [key, value] of Object.entries(stored)) {
      const tabId = Number(key.slice(3));
      if (!key.startsWith('pt:') || !Number.isInteger(tabId) || pageTexts.has(tabId) || !value || typeof value.x !== 'string') continue;
      pageTexts.set(tabId, { tabId, url: String(value.u || ''), text: value.x, t: Number(value.t) || 0, bytes: textBytes(value.x) }); // (folded when first searched)
    }
  }).catch(() => {});
  return pageTextsRead;
}
// A page's text, from its content script; false when it isn't wanted (Settings -> Search inside pages is off).
async function keepPageText(tabId, url, text) {
  const preferences = preferencesKnown || await readPreferences();
  if (preferences.searchPages === false) return false;
  await readPageTexts();
  const clean = cleanPageText(text), t = Date.now();
  pageTexts.delete(tabId); // (the map's order is the order they were read in: this one is the newest now)
  pageTexts.set(tabId, { tabId, url, text: clean, t, bytes: textBytes(clean) });
  // Over the total (in bytes, as storage.session's quota counts them), the pages read longest ago go.
  let total = 0;
  for (const page of pageTexts.values()) total += page.bytes;
  const dropped = [];
  for (const [id, page] of pageTexts) {
    if (total <= LIMITS.PAGE_TEXT_TOTAL_BYTES || id === tabId) break;
    total -= page.bytes;
    pageTexts.delete(id);
    dropped.push(pageTextKey(id));
  }
  await chrome.storage.session.set({ [pageTextKey(tabId)]: { u: url, x: clean, t } }).catch(() => {});
  if (dropped.length) chrome.storage.session.remove(dropped).catch(() => {});
  return true;
}
function forgetPageText(tabId) {
  pageTexts.delete(tabId);
  chrome.storage.session.remove(pageTextKey(tabId)).catch(() => {});
}
async function forgetPageTexts() {
  await readPageTexts();
  const keys = [...pageTexts.keys()].map(pageTextKey);
  pageTexts.clear();
  if (keys.length) await chrome.storage.session.remove(keys).catch(() => {});
}

// ---------------------------------------------------------------- page highlights (utils/highlights.js)
// highlighter.js goes into a page's top frame only when the page has highlights (as it finishes loading) or one is being
// made (highlight-hook.js asks as text is selected, the right-click menu, a shortcut): every other page runs only the hook,
// which waits for a selection. What a page changes is about its own tab's page only: this worker knows its address.
let highlightKeys = null; // a promise of the keys of the pages that have highlights, read again once they change
const pagesWithHighlights = () => (highlightKeys ||= getHighlights().then((pages) => new Set(Object.keys(pages)), () => { highlightKeys = null; return new Set(); }));
const paintedTabs = new Set(); // tabs whose page was given highlighter.js (it may have gone since: a page loaded again)
const highlightFocus = new Map(); // tabId -> the highlight to go to as its page shows it (the switcher's Highlights)
const HIGHLIGHT_THEN = ['toolbar', 'highlight', 'note', 'panel'];
chrome.storage.onChanged.addListener((changes, area) => { if (area === 'local' && changes[KEY.HIGHLIGHTS]) highlightKeys = null; });
chrome.tabs.onRemoved.addListener((tabId) => { paintedTabs.delete(tabId); highlightFocus.delete(tabId); });
const canHighlight = (tab) => !!tab && Number.isInteger(tab.id) && !tab.incognito && INJECTABLE.test(tab.url || '') && !ownPage(tab.url);
// Tell the page's highlighter something: resolves to whether one was there to hear it.
const tellHighlighter = (tabId, message) => chrome.tabs.sendMessage(tabId, { type: MESSAGE.HIGHLIGHT, ...message }, { frameId: 0 }).then((answer) => answer === true, () => false);
// Its style (which no Content-Security-Policy of the page blocks), the anchoring, what selected text is, then highlighter.js.
async function injectHighlighter(tab) {
  if (!canHighlight(tab)) return false;
  const target = { tabId: tab.id, frameIds: [0] };
  try {
    await chrome.scripting.insertCSS({ target, css: HIGHLIGHT_PAGE_CSS });
    await chrome.scripting.executeScript({ target, func: highlightAnchoring, args: [true, LIMITS.HIGHLIGHT_CONTEXT] });
    await chrome.scripting.executeScript({ target, func: selectionInsights, args: [true] });
    await chrome.scripting.executeScript({ target, files: ['utils/arrow-keys.js', 'utils/page-tool-ui.js', 'highlighter.js'] });
  } catch { return false; }
  paintedTabs.add(tab.id);
  return true;
}
// Do this (HIGHLIGHT_THEN) on the page, its highlighter put in first when it has none.
async function highlightInPage(tab, action) {
  if (!canHighlight(tab)) return false;
  if (paintedTabs.has(tab.id) && await tellHighlighter(tab.id, { action })) return true;
  return (await injectHighlighter(tab)) && tellHighlighter(tab.id, { action });
}
// A page has finished loading (or went to another address without loading): its highlights drawn, those of its new address.
async function paintHighlights(tab) {
  if (!canHighlight(tab)) return;
  if (paintedTabs.has(tab.id) && await tellHighlighter(tab.id, { action: 'refresh' })) return;
  paintedTabs.delete(tab.id);
  const key = highlightKey(tab.url);
  if (key && (await pagesWithHighlights()).has(key)) await injectHighlighter(tab);
}
chrome.tabs.onUpdated.addListener((tabId, changes, tab) => {
  if (changes.status === 'complete' || (changes.url && tab.status === 'complete')) paintHighlights(tab).catch(() => {});
});
const CUSTOM_HIGHLIGHT_COLORS_SHOWN = 8; // keep in sync with CUSTOMS_SHOWN in highlighter.js
// The toolbar's Ask: the assistant opened in a new tab beside the page, the question asked in its address.
const ASK_ASSISTANT_URLS = {
  claude: 'https://claude.ai/new?q=', chatgpt: 'https://chatgpt.com/?q=', perplexity: 'https://www.perplexity.ai/search?q=', google: 'https://www.google.com/search?udm=50&q=',
};
const ASK_KINDS = ['explain', 'summarize', 'check']; // its ready questions (anything else typed: 'question')
const INSIGHT_KINDS = ['unit', 'currency', 'time', 'jwt', 'base64', 'url', 'html', 'json', 'color', 'math', 'link']; // utils/selection-insights.js
const SELECTION_SENT_MAX = 4000; // characters of a selection put in an address (an assistant's, Google Translate's)
const SELECTION_SEARCH_MAX = 400;
const sentText = (value) => {
  const text = typeof value === 'string' ? value.trim() : '';
  return text.length > SELECTION_SENT_MAX ? text.slice(0, SELECTION_SENT_MAX - 1) + '…' : text;
};
// Translate's language (Settings), else the browser's when it is one of TRANSLATE_LANGUAGES, else English.
function translateTarget(preference) {
  if (TRANSLATE_LANGUAGES.includes(preference)) return preference;
  const browser = String(navigator.language || 'en');
  if (/^zh-(TW|HK|MO|Hant)/i.test(browser)) return 'zh-Hant';
  const base = { iw: 'he', nb: 'no', nn: 'no' }[browser.split('-')[0].toLowerCase()] || browser.split('-')[0].toLowerCase();
  return TRANSLATE_LANGUAGES.includes(base) ? base : 'en';
}
// The currency money selected is shown in (Settings), else the browser's region's (the euro's countries, as of 2026).
const EURO_REGIONS = new Set(['AT', 'BE', 'BG', 'HR', 'CY', 'EE', 'FI', 'FR', 'DE', 'GR', 'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PT', 'SK', 'SI', 'ES']);
const REGION_CURRENCIES = {
  US: 'USD', GB: 'GBP', JP: 'JPY', CN: 'CNY', IN: 'INR', CA: 'CAD', AU: 'AUD', NZ: 'NZD', CH: 'CHF', SE: 'SEK', NO: 'NOK', DK: 'DKK', PL: 'PLN', CZ: 'CZK', HU: 'HUF',
  RO: 'RON', TR: 'TRY', IL: 'ILS', AE: 'AED', SA: 'SAR', RU: 'RUB', UA: 'UAH', BR: 'BRL', MX: 'MXN', ZA: 'ZAR', KR: 'KRW', SG: 'SGD', HK: 'HKD', TH: 'THB',
};
function currencyFor(preference) {
  if (CONVERT_CURRENCIES.includes(preference)) return preference;
  let region = '';
  try { region = new Intl.Locale(navigator.language || 'en').maximize().region || ''; } catch {}
  return EURO_REGIONS.has(region) ? 'EUR' : REGION_CURRENCIES[region] || 'USD';
}
const hostOf = (url) => { try { return new URL(url).hostname; } catch { return ''; } };
const openNextTo = (tab, url) => chrome.tabs.create({ url, index: tab.index + 1, openerTabId: tab.id, windowId: tab.windowId, active: true });
// A web search in a new tab beside the page, with the browser's search engine (the `search` permission), else Google.
async function searchNextTo(tab, text) {
  if (!chrome.search || typeof chrome.search.query !== 'function') return openNextTo(tab, 'https://www.google.com/search?q=' + encodeURIComponent(text));
  const created = await chrome.tabs.create({ index: tab.index + 1, openerTabId: tab.id, windowId: tab.windowId, active: true });
  return chrome.search.query({ text, tabId: created.id });
}
// The texts highlighter.js shows, in the language of Windowful tabs.
async function highlighterTexts(tab, preferences = {}) {
  await loadLang();
  const assistant = translate('assistantName', { assistant: ASK_ASSISTANT_URLS[preferences.askAssistant] ? preferences.askAssistant : 'claude' });
  return {
    toolbar: translate('highlightToolbar'), addNote: translate('noteAdd'), editNote: translate('noteEdit'),
    colors: Object.fromEntries(HIGHLIGHT_COLORS.map((color) => [color, translate('groupColorName', { color })])),
    customColor: translate('highlightColorCustom'), pickColor: translate('highlightColorPick'), useColor: translate('highlightColorUse'),
    colorHex: translate('highlightColorHex'), colorHue: translate('highlightColorHue'), colorShade: translate('highlightColorShade'), colorRecent: translate('highlightColorRecent'),
    copy: translate('highlightCopy'), copyLink: translate('highlightCopyLink'), copied: translate('highlightCopied'), linkCopied: translate('highlightLinkCopied'),
    copyFailed: translate('highlightCopyFailed'), remove: translate('highlightDelete'), removed: translate('highlightDeleted'), undo: translate('undo'),
    notePlaceholder: translate('highlightNotePlaceholder'), cancel: translate('cancel'), save: translate('bookmarksViewSave'),
    panel: translate('highlightsPanelTitle'), close: translate('noteCloseButton'), pageNote: translate('highlightsPageNote'), pageNotePlaceholder: translate('notePlaceholder'),
    empty: translate('highlightsPanelEmpty'), onPage: translate('highlightsOnPage'), orphaned: translate('highlightsOrphaned'), orphanedHint: translate('highlightsOrphanedHint'),
    all: translate('highlightsAll'), full: translate('highlightsFull', { count: LIMITS.HIGHLIGHTS_PER_PAGE_MAX }), failed: translate('highlightFailed'),
    translate: translate('selectionTranslate'), translateTo: translate('selectionTranslateTo'), translateFrom: translate('selectionTranslateFrom'),
    translating: translate('selectionTranslating'), translatePreparing: translate('selectionTranslatePreparing'), translateSame: translate('selectionTranslateSame'),
    translateUnavailable: translate('selectionTranslateUnavailable'), translateFailed: translate('selectionTranslateFailed'), translateWeb: translate('selectionTranslateWeb'),
    ask: translate('selectionAsk', { assistant }), askPlaceholder: translate('selectionAskPlaceholder', { assistant }), askSend: translate('selectionAskSend'),
    askNote: translate('selectionAskNote', { assistant }), askKinds: Object.fromEntries(ASK_KINDS.map((kind) => [kind, translate('selectionAskKind', { kind })])),
    search: translate('selectionSearch'), searchSite: translate('selectionSearchSite', { host: hostOf(tab.url) || '—' }),
    speak: translate('selectionSpeak'), reading: translate('selectionReading'), pause: translate('selectionPause'), resume: translate('selectionResume'),
    stop: translate('selectionStop'), speed: translate('selectionSpeed'),
    more: translate('selectionMore'), snippet: translate('selectionSnippet'), snippetSaved: translate('selectionSnippetSaved'), snippetEdit: translate('selectionSnippetEdit'),
    snippetsFull: translate('pageToastSnippetsFull'), markdown: translate('selectionMarkdown'), markdownCopied: translate('selectionMarkdownCopied'),
    kinds: Object.fromEntries(INSIGHT_KINDS.map((kind) => [kind, translate('selectionInsightKind', { kind })])), insights: translate('selectionInsights'),
    details: translate('selectionDetails'), open: translate('selectionOpen'), converting: translate('selectionConverting'), rateFailed: translate('selectionRateFailed'),
    expires: translate('selectionTokenExpires', { expired: 'no' }), expired: translate('selectionTokenExpires', { expired: 'yes' }),
  };
}
// What the page's highlighter starts from: its highlights, its note, the texts, and the highlight to go to (the switcher's).
async function highlightState(tab) {
  const [pages, notes, preferences] = await Promise.all([getHighlights(), getNotes(), currentPreferences()]);
  const texts = await highlighterTexts(tab, preferences);
  const key = highlightKey(tab.url);
  const focus = highlightFocus.get(tab.id);
  highlightFocus.delete(tab.id);
  // (the colours of one's own used lately, on any page, newest first: the toolbar offers the first again, the picker them all)
  const owns = [];
  for (const page of Object.values(pages)) for (const item of page.items) if (item.color.startsWith('#')) owns.push(item);
  const customs = [...new Set(owns.sort((first, second) => second.t - first.t).map((item) => item.color))].slice(0, CUSTOM_HIGHLIGHT_COLORS_SHOWN);
  return {
    texts, items: (pages[key] && pages[key].items) || [], customs, note: (notes[key] && notes[key].n) || '', toolbar: preferences.highlightToolbar !== false,
    insights: preferences.selectionInsights !== false, translateTo: translateTarget(preferences.translateTo), languages: TRANSLATE_LANGUAGES,
    ...pageDirection(), watch: LIMITS.HIGHLIGHT_WATCH_MILLISECONDS, ...(typeof focus === 'string' ? { focus } : {}),
  };
}
// What a page's highlight-hook.js or highlighter.js asks, about the page its tab shows.
async function highlightFromPage(tab, message) {
  const url = tab.url;
  switch (message.action) {
    case 'load':
      if (HIGHLIGHT_THEN.includes(message.then)) await highlightInPage(tab, message.then);
      return {};
    case 'state': return highlightState(tab);
    case 'colors': { // the style of colours of one's own, as the page first shows them
      const css = Array.isArray(message.colors) ? customHighlightCss(message.colors.slice(0, LIMITS.HIGHLIGHTS_PER_PAGE_MAX)) : '';
      if (css) await chrome.scripting.insertCSS({ target: { tabId: tab.id, frameIds: [0] }, css }).catch(() => {});
      return {};
    }
    case 'add': {
      if (!message.item || typeof message.item !== 'object') return {};
      const kept = (await getHighlights())[highlightKey(url)];
      if (kept && kept.items.length >= LIMITS.HIGHLIGHTS_PER_PAGE_MAX) return { full: true };
      const item = await addHighlight(url, typeof message.title === 'string' ? message.title : tab.title, message.item);
      return item ? { item } : {};
    }
    case 'update': {
      if (typeof message.id !== 'string') return {};
      const change = { ...(typeof message.color === 'string' && { color: message.color }), ...(typeof message.note === 'string' && { note: message.note }) };
      return { item: await editHighlight(url, message.id, change) };
    }
    case 'remove': return { removed: Array.isArray(message.ids) ? await removeHighlights(url, message.ids.filter((id) => typeof id === 'string').slice(0, LIMITS.HIGHLIGHTS_PER_PAGE_MAX)) : [] };
    case 'restore': return { count: Array.isArray(message.items) ? await restoreHighlights(url, typeof message.title === 'string' ? message.title : tab.title, message.items.slice(0, LIMITS.HIGHLIGHTS_PER_PAGE_MAX)) : 0 };
    case 'note':
      if (typeof message.text === 'string') await setNote(url, message.text);
      return {};
    case 'all':
      trigger(0, tab, 'icon', false, false, '', 'highlights'); // (the switcher, showing every page's highlights)
      return {};
    // The selection's tools: Ask an assistant, Search, Translate on the web, open an address, money in your currency,
    // its words counted, kept as a snippet.
    case 'ask': {
      const text = sentText(message.text);
      const kind = ASK_KINDS.includes(message.kind) ? message.kind : 'question';
      const question = kind === 'question' && typeof message.question === 'string' ? message.question.trim().slice(0, 500) : '';
      if (!text || (kind === 'question' && !question)) return {};
      const preferences = await currentPreferences();
      await loadLang();
      const prompt = translate('selectionPrompt', { kind, text, question, title: tab.title || hostOf(url), url });
      await openNextTo(tab, (ASK_ASSISTANT_URLS[preferences.askAssistant] || ASK_ASSISTANT_URLS.claude) + encodeURIComponent(prompt));
      return { ok: true };
    }
    case 'search': {
      const text = typeof message.text === 'string' ? message.text.replace(/\s+/g, ' ').trim().slice(0, SELECTION_SEARCH_MAX) : '';
      if (!text) return {};
      const host = message.site === true ? hostOf(url) : '';
      await searchNextTo(tab, host ? `${text} site:${host}` : text);
      return { ok: true };
    }
    case 'translate': { // Google Translate, where the browser can't translate on the device
      const text = sentText(message.text);
      if (!text) return {};
      const to = TRANSLATE_LANGUAGES.includes(message.to) ? message.to : translateTarget((await currentPreferences()).translateTo);
      const google = { 'zh-Hant': 'zh-TW', zh: 'zh-CN', he: 'iw' }[to] || to;
      await openNextTo(tab, `https://translate.google.com/?sl=auto&tl=${encodeURIComponent(google)}&text=${encodeURIComponent(text)}&op=translate`);
      return { ok: true };
    }
    case 'translateTo': // the language chosen in Translate, kept for next time
      if (TRANSLATE_LANGUAGES.includes(message.to)) await updatePreferences({ translateTo: message.to });
      return {};
    case 'open': {
      let address = null;
      try { address = new URL(message.url); } catch {}
      if (!address || !/^https?:$/.test(address.protocol)) return {};
      await openNextTo(tab, address.href);
      return { ok: true };
    }
    case 'rate': {
      const amount = Number(message.amount), from = message.currency;
      if (!Number.isFinite(amount) || typeof from !== 'string' || !/^[A-Z]{3}$/.test(from)) return {};
      let to = currencyFor((await currentPreferences()).convertCurrency);
      if (to === from) to = from === 'USD' ? 'EUR' : 'USD';
      let rates, updated;
      try { ({ rates, updated } = await exchangeRates()); } catch { return { failed: true }; }
      if (!rates[from] || !rates[to]) return { failed: true };
      await loadLang();
      const date = new Intl.DateTimeFormat(uiLang(), { dateStyle: 'medium' }).format(updated);
      return { value: (amount / rates[from]) * rates[to], to, note: translate('selectionRateNote', { date }) };
    }
    case 'stats': {
      const words = Number.isInteger(message.words) && message.words >= 0 ? message.words : 0;
      const characters = Number.isInteger(message.characters) && message.characters >= 0 ? message.characters : 0;
      await loadLang();
      return { text: translate('selectionStats', { words, characters, minutes: Math.max(1, Math.round(words / 230)) }) };
    }
    case 'snippet': return addSnippetOf(typeof message.text === 'string' ? message.text : '');
    case 'snippets':
      trigger(0, tab, 'icon', false, false, '', isSnippetId(message.id) ? 'snippets:' + message.id : 'snippets');
      return {};
    default: return {};
  }
}
// The switcher's Highlights: show the page (its tab, else a new one) and go to the highlight there.
async function openHighlight(url, id) {
  const key = highlightKey(url);
  if (!key || !INJECTABLE.test(url)) return { ok: false };
  const tabs = await chrome.tabs.query({});
  let tab = tabs.find((other) => !other.incognito && highlightKey(other.url || other.pendingUrl || '') === key);
  if (!tab) {
    tab = await chrome.tabs.create({ url });
    if (typeof id === 'string') highlightFocus.set(tab.id, id);
    return { ok: true };
  }
  await chrome.tabs.update(tab.id, { active: true });
  await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
  if (typeof id !== 'string') return { ok: true };
  highlightFocus.set(tab.id, id);
  if (tab.status !== 'complete' || tab.discarded) return { ok: true }; // (its page asks for it as it finishes loading)
  if (paintedTabs.has(tab.id) && await tellHighlighter(tab.id, { action: 'focus', id })) highlightFocus.delete(tab.id);
  else await injectHighlighter(tab);
  return { ok: true };
}

const fromContentScript = (sender) => !!sender.tab && Number.isInteger(sender.tab.id) && !isOwnUrl(sender.url);
const fromSwitcher = (sender) => isOwnUrl(sender.url, SWITCHER_PAGE);

// ---------------------------------------------------------------- sticky notes on pages (utils/sticky-notes.js)
// sticky-notes.js goes into a page's top frame only when the page has notes (as it finishes loading) or one is being added
// (the Sticky note page tool). As with highlights, what a page changes is about its own tab's page only.
let stickyKeys = null; // a promise of the keys of the pages that have notes shown (not put away), read again once they change
const pagesWithStickyNotes = () => (stickyKeys ||= getStickyNotes().then((pages) => new Set(Object.keys(pages).filter((key) => !pages[key].hidden)), () => { stickyKeys = null; return new Set(); }));
const stuckTabs = new Set(); // tabs whose page was given sticky-notes.js (it may have gone since: a page loaded again)
const stickyFocus = new Map(); // tabId -> the note to go to as its page shows it (the switcher's Sticky notes)
chrome.storage.onChanged.addListener((changes, area) => { if (area === 'local' && changes[KEY.STICKY_NOTES]) stickyKeys = null; });
chrome.tabs.onRemoved.addListener((tabId) => { stuckTabs.delete(tabId); stickyFocus.delete(tabId); });
const canStick = (tab) => canHighlight(tab);
// Tell the page's notes something: resolves to whether they were there to hear it.
const tellStickyNotes = (tabId, message) => chrome.tabs.sendMessage(tabId, { type: MESSAGE.STICKY_NOTES, ...message }, { frameId: 0 }).then((answer) => answer === true, () => false);
// Where notes go (which no page can reach), then sticky-notes.js.
async function injectStickyNotes(tab) {
  if (!canStick(tab)) return false;
  const target = { tabId: tab.id, frameIds: [0] };
  try {
    await chrome.scripting.executeScript({ target, func: pageAnchors, args: [true] });
    await chrome.scripting.executeScript({ target, func: stickyPlacement, args: [true] });
    await chrome.scripting.executeScript({ target, files: ['utils/arrow-keys.js', 'utils/page-tool-ui.js', 'sticky-notes.js'] });
  } catch { return false; }
  stuckTabs.add(tab.id);
  return true;
}
// A page has finished loading (or went to another address without loading): its notes shown, those of its new address.
async function paintStickyNotes(tab) {
  if (!canStick(tab)) return;
  if (stuckTabs.has(tab.id) && await tellStickyNotes(tab.id, { action: 'refresh' })) return;
  stuckTabs.delete(tab.id);
  const key = stickyKey(tab.url);
  if (key && (await pagesWithStickyNotes()).has(key)) await injectStickyNotes(tab);
}
chrome.tabs.onUpdated.addListener((tabId, changes, tab) => {
  if (changes.status === 'complete' || (changes.url && tab.status === 'complete')) paintStickyNotes(tab).catch(() => {});
});
/**
 * The Sticky note page tools, in the page: a new note (`message` { action: 'add', from }: where it was right-clicked, from
 * the menu: `from` 'menu'), or its notes put away or shown again ({ action: 'toggle' }).
 */
async function stickyNotesInPage(tab, say, message) {
  await loadLang();
  if (tab.incognito) { say(translate('stickyNotesPrivate')); return null; }
  if (canStick(tab) && ((stuckTabs.has(tab.id) && await tellStickyNotes(tab.id, message)) || ((await injectStickyNotes(tab)) && await tellStickyNotes(tab.id, message)))) return null;
  say(translate('pageToolsCantRun'));
  return null;
}
// The switcher's Sticky notes: show the page (its tab, else a new one) and go to the note there.
async function openStickyNote(url, id) {
  const key = stickyKey(url);
  if (!key || !INJECTABLE.test(url)) return { ok: false };
  const tabs = await chrome.tabs.query({});
  let tab = tabs.find((other) => !other.incognito && stickyKey(other.url || other.pendingUrl || '') === key);
  if (!tab) {
    tab = await chrome.tabs.create({ url });
    if (typeof id === 'string') stickyFocus.set(tab.id, id);
    return { ok: true };
  }
  await chrome.tabs.update(tab.id, { active: true });
  await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
  if (typeof id !== 'string') return { ok: true };
  stickyFocus.set(tab.id, id);
  if (tab.status !== 'complete' || tab.discarded) return { ok: true }; // (its page asks for it as it finishes loading)
  if (stuckTabs.has(tab.id) && await tellStickyNotes(tab.id, { action: 'reveal', id })) stickyFocus.delete(tab.id);
  else await injectStickyNotes(tab);
  return { ok: true };
}
// The texts sticky-notes.js shows, in the language of Windowful tabs (`today` and `yesterday` with "{time}" to fill in).
async function stickyNoteTexts() {
  await loadLang();
  return {
    note: translate('stickyNote'), placeholder: translate('stickyNotePlaceholder'), move: translate('stickyNoteMove'), resize: translate('stickyNoteResize'),
    color: translate('stickyNoteColor'), colors: Object.fromEntries(STICKY_COLORS.map((color) => [color, translate('groupColorName', { color })])),
    collapse: translate('stickyNoteCollapse'), expand: translate('stickyNoteExpand'), remove: translate('stickyNoteDelete'), removed: translate('stickyNoteDeleted'),
    undo: translate('undo'), full: translate('stickyNotesFull', { count: LIMITS.STICKY_NOTES_PER_PAGE_MAX }),
    duplicate: translate('stickyNoteDuplicate'), copy: translate('stickyNoteCopy'), copied: translate('stickyNoteCopied'), copyFailed: translate('stickyNoteCopyFailed'),
    hidden: translate('stickyNotesHidden'), show: translate('stickyNotesShow'), none: translate('stickyNotesNone'),
    saveFailed: translate('storageWriteFailed'), storageFull: translate('storageFull'),
    today: translate('stickyNoteToday', { time: '{time}' }), yesterday: translate('stickyNoteYesterday', { time: '{time}' }),
  };
}
// What a page's sticky-notes.js asks, about the page its tab shows.
async function stickyFromPage(tab, message) {
  const url = tab.url, title = tab.title;
  switch (message.action) {
    case 'state': {
      const [pages, texts] = await Promise.all([getStickyNotes(), stickyNoteTexts()]);
      const page = pages[stickyKey(url)];
      const focus = stickyFocus.get(tab.id);
      stickyFocus.delete(tab.id);
      return { texts, items: page ? page.items : [], hidden: !!(page && page.hidden), ...pageDirection(), ...(typeof focus === 'string' ? { focus } : {}) };
    }
    case 'add': {
      if (!message.item || typeof message.item !== 'object') return {};
      const item = await addStickyNote(url, title, message.item);
      if (!item) return { full: !!stickyKey(url) };
      // (the same page in other tabs shows it too: those that had no notes are given them)
      const key = stickyKey(url);
      for (const other of await chrome.tabs.query({})) if (other.id !== tab.id && stickyKey(other.url || '') === key && !stuckTabs.has(other.id)) injectStickyNotes(other).catch(() => {});
      return { item };
    }
    case 'update':
      if (typeof message.id !== 'string' || !message.change || typeof message.change !== 'object') return {};
      return { item: await editStickyNote(url, message.id, message.change) };
    case 'remove': return { removed: Array.isArray(message.ids) ? await removeStickyNotes(url, message.ids.filter((id) => typeof id === 'string').slice(0, LIMITS.STICKY_NOTES_PER_PAGE_MAX)) : [] };
    case 'restore': return { count: Array.isArray(message.items) ? await restoreStickyNotes(url, title, message.items.slice(0, LIMITS.STICKY_NOTES_PER_PAGE_MAX)) : 0 };
    case 'hide': return { hidden: await setStickyHidden(url, message.hidden === true) };
    default: return {};
  }
}

// ---------------------------------------------------------------- drawings on pages (utils/drawings.js)
// draw.js goes into a page's top frame only when the page has drawings shown (as it finishes loading) or the Draw page tool
// opens on it. What a page changes is about its own tab's page only. In a private window it draws, and keeps nothing.
let drawingKeys = null; // a promise of the keys of the pages that have drawings shown (not put away), read again once they change
const pagesWithDrawings = () => (drawingKeys ||= getDrawingIndex().then((pages) => new Set(Object.keys(pages).filter((key) => !pages[key].hidden)), () => { drawingKeys = null; return new Set(); }));
const drawTabs = new Set(); // tabs whose page was given draw.js (it may have gone since: a page loaded again)
chrome.storage.onChanged.addListener((changes, area) => { if (area === 'local' && changes[KEY.DRAWINGS]) drawingKeys = null; });
chrome.tabs.onRemoved.addListener((tabId) => drawTabs.delete(tabId));
const canDraw = (tab) => !!tab && Number.isInteger(tab.id) && INJECTABLE.test(tab.url || '') && !ownPage(tab.url);
// Tell the page's drawings something: resolves to whether they were there to hear it.
const tellDraw = (tabId, message) => chrome.tabs.sendMessage(tabId, { type: MESSAGE.DRAW, ...message }, { frameId: 0 }).then((answer) => answer === true, () => false);
// Where drawings go back to and their geometry (which no page can reach), then draw.js.
async function injectDraw(tab) {
  if (!canDraw(tab)) return false;
  const target = { tabId: tab.id, frameIds: [0] };
  try {
    await chrome.scripting.executeScript({ target, func: pageAnchors, args: [true] });
    await chrome.scripting.executeScript({ target, func: drawingGeometry, args: [true] });
    await chrome.scripting.executeScript({ target, files: ['utils/draggable.js', 'utils/page-tool-ui.js', 'draw.js'] });
  } catch { return false; }
  drawTabs.add(tab.id);
  return true;
}
// A page has finished loading (or went to another address without loading): its drawings shown, those of its new address.
async function paintDrawings(tab) {
  if (!canDraw(tab) || tab.incognito) return;
  if (drawTabs.has(tab.id) && await tellDraw(tab.id, { action: 'refresh' })) return;
  drawTabs.delete(tab.id);
  const key = drawingPageKey(tab.url);
  if (key && (await pagesWithDrawings()).has(key)) await injectDraw(tab);
}
chrome.tabs.onUpdated.addListener((tabId, changes, tab) => {
  if (changes.status === 'complete' || (changes.url && tab.status === 'complete')) paintDrawings(tab).catch(() => {});
});
// The Draw page tool, in the page: drawing starts (or stops, when it had started).
async function drawInPage(tab, say) {
  await loadLang();
  if (canDraw(tab) && ((drawTabs.has(tab.id) && await tellDraw(tab.id, { action: 'toggle' })) || ((await injectDraw(tab)) && await tellDraw(tab.id, { action: 'toggle' })))) return null;
  say(translate('pageToolsCantRun'));
  return null;
}
// The switcher's Drawings: show the page (its tab, else a new one), its drawings shown if they were put away.
async function openDrawing(url) {
  const key = drawingPageKey(url);
  if (!key || !INJECTABLE.test(url)) return { ok: false };
  if ((await getDrawingIndex())[key]?.hidden) await setDrawingHidden(url, false);
  const tab = (await chrome.tabs.query({})).find((other) => !other.incognito && drawingPageKey(other.url || other.pendingUrl || '') === key);
  if (!tab) {
    await chrome.tabs.create({ url });
    return { ok: true };
  }
  await chrome.tabs.update(tab.id, { active: true });
  await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
  if (tab.status === 'complete' && !tab.discarded && !drawTabs.has(tab.id)) await injectDraw(tab);
  return { ok: true };
}
// The texts draw.js shows, in the language of Windowful tabs.
async function drawTexts() {
  await loadLang();
  return {
    toolbar: translate('drawToolbar'), grip: translate('drawGrip'), move: translate('popupMove'), moveTip: translate('popupMoveTip'), properties: translate('drawProperties'),
    tools: {
      select: translate('drawToolSelect'), pen: translate('drawToolPen'), marker: translate('drawToolMarker'), line: translate('drawToolLine'), arrow: translate('drawToolArrow'),
      rect: translate('drawToolRect'), ellipse: translate('drawToolEllipse'), text: translate('drawToolText'), image: translate('drawToolImage'), eraser: translate('drawToolEraser'),
    },
    undo: translate('undo'), redo: translate('drawRedo'), clear: translate('drawClear'), hide: translate('drawHide'), done: translate('drawDone'),
    stroke: translate('drawStroke'), fill: translate('drawFill'), noFill: translate('drawNoFill'), custom: translate('drawCustomColor'),
    colors: Object.fromEntries(['black', 'grey', 'white', 'red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink'].map((color) => [color, translate('drawColorName', { color })])),
    width: translate('drawWidth'), dash: translate('drawDash'), dashes: { solid: translate('drawDashSolid'), dashed: translate('drawDashDashed'), dotted: translate('drawDashDotted') },
    pattern: translate('drawPattern'), patterns: { solid: translate('drawPatternSolid'), hatch: translate('drawPatternHatch'), cross: translate('drawPatternCross'), dots: translate('drawPatternDots') },
    opacity: translate('drawOpacity'), radius: translate('drawRadius'),
    pen: translate('drawPenKind'), pens: { smooth: translate('drawPenSmooth'), pencil: translate('drawPenPencil') },
    font: translate('drawFont'), fonts: { sans: translate('drawFontSans'), serif: translate('drawFontSerif'), mono: translate('drawFontMono'), hand: translate('drawFontHand') },
    forward: translate('drawForward'), backward: translate('drawBackward'), duplicate: translate('drawDuplicate'), remove: translate('drawDelete'),
    snapping: translate('drawSnapHint'), placeholder: translate('drawTextPlaceholder'), surface: translate('drawSurface'),
    rotation: translate('drawRotation'), rotateLeft: translate('drawRotateLeft'), rotateRight: translate('drawRotateRight'), straighten: translate('drawStraighten'),
    rotateHint: translate('drawRotateHint'), crop: translate('drawCrop'), uncrop: translate('drawUncrop'), cropApply: translate('drawCropApply'),
    cropCancel: translate('drawCropCancel'), cropHint: translate('drawCropHint'),
    cleared: translate('drawCleared'), hidden: translate('drawHidden'), show: translate('drawShow'), none: translate('drawNone'),
    full: translate('drawFull', { count: LIMITS.DRAWING_ITEMS_PER_PAGE_MAX }), tooBig: translate('drawTooBig'), imageTooBig: translate('drawImageTooBig'), imageFailed: translate('drawImageFailed'),
    private: translate('drawPrivate'), saveFailed: translate('storageWriteFailed'), storageFull: translate('storageFull'),
  };
}
// What a page's draw.js asks, about the page its tab shows (in a private window: its texts only, nothing kept).
async function drawFromPage(tab, message) {
  const url = tab.url;
  if (tab.incognito) return message.action === 'state' ? { texts: await drawTexts(), items: [], images: {}, hidden: false, rev: '', key: '', private: true, ...pageDirection() } : {};
  switch (message.action) {
    case 'state': {
      const [drawing, texts] = await Promise.all([getDrawing(url), drawTexts()]);
      return { texts, ...drawing, key: drawingPageKey(url), ...pageDirection() };
    }
    case 'save': {
      if (message.key !== drawingPageKey(url)) return { moved: true }; // (drawn on an address the tab has left since)
      const put = Array.isArray(message.put) ? message.put.slice(0, LIMITS.DRAWING_ITEMS_PER_PAGE_MAX) : [];
      const remove = Array.isArray(message.remove) ? message.remove.filter((id) => typeof id === 'string').slice(0, LIMITS.DRAWING_ITEMS_PER_PAGE_MAX) : [];
      const images = message.images && typeof message.images === 'object' && !Array.isArray(message.images) ? message.images : {};
      const answer = await saveDrawing(url, tab.title, { put, remove, images });
      if (!answer) return {};
      // (the same page in other tabs shows them too: those that had none are given them)
      const key = drawingPageKey(url);
      if (answer.count) for (const other of await chrome.tabs.query({})) if (other.id !== tab.id && !other.incognito && drawingPageKey(other.url || '') === key && !drawTabs.has(other.id)) injectDraw(other).catch(() => {});
      return answer;
    }
    case 'hide': return { hidden: await setDrawingHidden(url, message.hidden === true) };
    case 'picture': return drawPicture(message.data);
    default: return {};
  }
}
// A picture put on the page, made fit to keep (Settings -> Storage's largest side): { data, width, height, reduced (what was
// done, to say) }, or { tooBig } when even small it doesn't fit; {} when it can't be read (draw.js then makes it smaller itself).
async function drawPicture(data) {
  const blob = typeof data === 'string' && data.length <= LIMITS.DRAWING_PICTURE_READ_MAX ? blobOfDataUrl(data) : null;
  if (!blob || !/^image\//.test(blob.type) || typeof createImageBitmap !== 'function') return {};
  const [preferences] = await Promise.all([getPreferences(), loadLang()]);
  const picture = await shrinkPicture(blob, { side: preferences.pictureSide, max: LIMITS.DRAWING_IMAGE_MAX });
  if (!picture) return { tooBig: true };
  const reduced = picture.reduced ? translate('drawPictureReduced', { size: formatBytes(picture.bytes, uiLang()) }) : '';
  return { data: picture.blob === blob ? data : await dataUrlOfBlob(picture.blob), width: picture.width, height: picture.height, reduced };
}
// What a page's script is told when what it asked failed: { failed, quota (for want of room) }.
const failedAnswer = (error) => ({ failed: true, ...(isQuotaError(error) ? { quota: true } : {}) });

// ---------------------------------------------------------- the Accessibility check page tool (accessibility.js)
// axe-core, the rules (utils/accessibility.js) and the panel are put in the page's top frame only when the tool runs.
const canCheckAccessibility = (tab) => !!tab && Number.isInteger(tab.id) && INJECTABLE.test(tab.url || '') && !ownPage(tab.url);
// What the page gets, in order: axe-core, the criteria and standards (utils/wcag.js), the rules, the checks axe-core has none for
// (utils/accessibility-checks/, each registering itself with common.js), then the panel.
const ACCESSIBILITY_FILES = Object.freeze([
  'utils/vendor/axe.min.js', 'utils/wcag.js', 'utils/accessibility.js',
  ...['common', 'keyboard', 'focus', 'dialogs', 'bypass', 'motion', 'colors', 'target-size', 'text-spacing', 'forms'].map((name) => `utils/accessibility-checks/${name}.js`),
  'utils/arrow-keys.js', 'utils/draggable.js', 'utils/page-tool-ui.js', 'accessibility.js',
]);
// (runs in the page) The check there opens or closes: false when the page has none yet.
function toggleAccessibility(setup) {
  const api = window.__tabazingAccessibility;
  if (!api || !api.alive()) return false;
  api.toggle(setup);
  return true;
}
// The Accessibility check page tool, in the page: the check opens (or closes, when it was open).
async function accessibilityInPage(tab, say) {
  await loadLang();
  if (!canCheckAccessibility(tab)) { say(translate('pageToolsCantRun')); return null; }
  const target = { tabId: tab.id, frameIds: [0] };
  try {
    const setup = await accessibilityTexts();
    const toggled = async () => ((await chrome.scripting.executeScript({ target, func: toggleAccessibility, args: [setup] })) || [])[0]?.result === true;
    if (await toggled()) return null;
    await chrome.scripting.executeScript({ target, files: ACCESSIBILITY_FILES });
    if (await toggled()) return null;
  } catch { /* (a page that takes no scripts) */ }
  say(translate('pageToolsCantRun'));
  return null;
}
// The texts accessibility.js shows, in the language of Windowful tabs (their {placeholders} filled in by the page), and the
// titles and explanations of the rules found most (the others keep axe-core's English ones).
async function accessibilityTexts() {
  await loadLang();
  let target = '';
  try { target = (await chrome.storage.local.get(KEY.ACCESSIBILITY_TARGET))[KEY.ACCESSIBILITY_TARGET] || ''; } catch { /* (the default target) */ }
  return {
    target,
    texts: {
      title: translate('pageToolAccessibility'), tabOrder: translate('accessibilityTabOrder'), tabOrderHint: translate('accessibilityTabOrderHint'),
      rerun: translate('accessibilityRerun'), stop: translate('accessibilityStop'), dock: translate('accessibilityDock'), close: translate('actionClose'), move: translate('popupMove'), moveTip: translate('popupMoveTip'),
      severityFilter: translate('accessibilitySeverityFilter'), error: translate('accessibilityError'), warning: translate('accessibilityWarning'), notice: translate('accessibilityNotice'),
      review: translate('accessibilityReview'),
      ruleFilter: translate('accessibilityRuleFilter'), allRules: translate('accessibilityAllRules'), search: translate('accessibilitySearch'), findings: translate('accessibilityFindings'),
      checking: translate('accessibilityChecking', { percent: '{percent}' }), failed: translate('accessibilityFailed'),
      score: translate('accessibilityScore'), scoreLabel: translate('accessibilityScoreLabel', { score: '{score}' }), engine: translate('accessibilityEngine', { version: '{version}' }),
      noFindings: translate('accessibilityNoFindings'), noFindingsHint: translate('accessibilityNoFindingsHint'), noMatches: translate('accessibilityNoMatches'),
      pageWide: translate('accessibilityPageWide'), notShown: translate('accessibilityNotShown'),
      contrast: translate('accessibilityContrast', { ratio: '{ratio}', expected: '{expected}' }), textColor: translate('accessibilityTextColor'), backgroundColor: translate('accessibilityBackgroundColor'),
      details: translate('accessibilityDetails'), html: translate('accessibilityHtml'), selector: translate('accessibilitySelector'), copySelector: translate('accessibilityCopySelector'),
      showOnPage: translate('accessibilityShowOnPage'), bestPractice: translate('accessibilityBestPractice'), experimental: translate('accessibilityExperimental'),
      copyReport: translate('accessibilityCopyReport'), download: translate('accessibilityDownload'), format: translate('accessibilityFormat'),
      copied: translate('jsonViewerCopied'), copyFailed: translate('jsonViewerCopyFailed'),
      reportHeading: translate('accessibilityReportHeading'), jump: translate('accessibilityJump'), positiveTabindex: translate('accessibilityPositiveTabindex'),
      noFocus: translate('accessibilityNoFocus'),
      principles: translate('accessibilityPrinciples'), perceivable: translate('accessibilityPerceivable'), operable: translate('accessibilityOperable'),
      understandable: translate('accessibilityUnderstandable'), robust: translate('accessibilityRobust'),
      principleCounts: translate('accessibilityPrincipleCounts', { name: '{name}', fail: '{fail}', review: '{review}', pass: '{pass}' }),
      target: translate('accessibilityTarget'), standardFilter: translate('accessibilityStandardFilter'), allStandards: translate('accessibilityAllStandards'),
      levelFilter: translate('accessibilityLevelFilter'), level: translate('accessibilityLevel', { level: '{level}' }),
      groupBy: translate('accessibilityGroupBy'), groupByRule: translate('accessibilityGroupByRule'), groupByCriterion: translate('accessibilityGroupByCriterion'),
      groupByElement: translate('accessibilityGroupByElement'), notesHeading: translate('accessibilityNotesHeading'),
      vision: translate('accessibilityVision'), visionNone: translate('accessibilityVisionNone'), protanopia: translate('accessibilityProtanopia'),
      deuteranopia: translate('accessibilityDeuteranopia'), tritanopia: translate('accessibilityTritanopia'), achromatopsia: translate('accessibilityAchromatopsia'),
      draftStandard: translate('accessibilityDraftStandard', { name: '{name}' }), technique: translate('accessibilityTechnique', { id: '{id}' }),
      axeRule: translate('accessibilityAxeRule'), actRule: translate('accessibilityActRule', { id: '{id}' }), apgPattern: translate('accessibilityApgPattern', { name: '{name}' }),
      understanding: translate('accessibilityUnderstanding', { number: '{number}' }), howToMeet: translate('accessibilityHowToMeet'),
      outsideTarget: translate('accessibilityOutsideTarget'), reviewHint: translate('accessibilityReviewHint'),
      outcomeFail: translate('accessibilityOutcomeFail'), outcomeReview: translate('accessibilityOutcomeReview'), outcomePass: translate('accessibilityOutcomePass'),
      criteriaHeading: translate('accessibilityCriteriaHeading'), notChecked: translate('accessibilityNotChecked'), alsoIn: translate('accessibilityAlsoIn'),
      references: translate('accessibilityReferences'),
      // What the checks of utils/accessibility-checks/ found, and the limits of a check.
      detailLooksClickable: translate('accessibilityDetailLooksClickable', { why: '{why}' }), detailTabCancelled: translate('accessibilityDetailTabCancelled'),
      detailFocusPulledBack: translate('accessibilityDetailFocusPulledBack'),
      detailIndicatorContrast: translate('accessibilityDetailIndicatorContrast', { ratio: '{ratio}', expected: '{expected}', color: '{color}', against: '{against}' }),
      detailIndicatorThin: translate('accessibilityDetailIndicatorThin', { expected: '{expected}' }), detailHiddenBy: translate('accessibilityDetailHiddenBy', { selector: '{selector}' }),
      detailTabLeaves: translate('accessibilityDetailTabLeaves'), detailNotAriaModal: translate('accessibilityDetailNotAriaModal'),
      detailEdgeContrast: translate('accessibilityDetailEdgeContrast', { ratio: '{ratio}', expected: '{expected}', color: '{color}', against: '{against}' }),
      detailTurnsByItself: translate('accessibilityDetailTurnsByItself'), detailPlaysByItself: translate('accessibilityDetailPlaysByItself'),
      detailMovesByItself: translate('accessibilityDetailMovesByItself'), detailTabStops: translate('accessibilityDetailTabStops', { count: '{count}' }),
      detailLiveWhileMoving: translate('accessibilityDetailLiveWhileMoving', { value: '{value}' }), detailSheetsUnreadable: translate('accessibilityDetailSheetsUnreadable'),
      detailNoReducedMotion: translate('accessibilityDetailNoReducedMotion'), detailTargetMissing: translate('accessibilityDetailTargetMissing', { target: '{target}' }),
      detailTargetHidden: translate('accessibilityDetailTargetHidden', { target: '{target}' }), detailStopsBeforeMain: translate('accessibilityDetailStopsBeforeMain', { count: '{count}' }),
      detailTargetSize: translate('accessibilityDetailTargetSize', { width: '{width}', height: '{height}', expected: '{expected}' }),
      detailScrollsSideways: translate('accessibilityDetailScrollsSideways', { width: '{width}' }), detailAutocomplete: translate('accessibilityDetailAutocomplete', { token: '{token}' }),
      noteScanCapped: translate('accessibilityNoteScanCapped', { count: '{count}' }), noteFindingsCapped: translate('accessibilityNoteFindingsCapped', { count: '{count}' }),
      noteFieldsCapped: translate('accessibilityNoteFieldsCapped', { count: '{count}' }), noteTabsCapped: translate('accessibilityNoteTabsCapped', { count: '{count}' }),
      noteFrames: translate('accessibilityNoteFrames', { count: '{count}' }), noteTimeUp: translate('accessibilityNoteTimeUp'), noteStopped: translate('accessibilityNoteStopped'),
    },
    plurals: {
      errors: pluralForms((count) => translate('accessibilityErrors', { count })),
      warnings: pluralForms((count) => translate('accessibilityWarnings', { count })),
      notices: pluralForms((count) => translate('accessibilityNotices', { count })),
      reviews: pluralForms((count) => translate('accessibilityReviews', { count })),
      more: pluralForms((count) => translate('accessibilityShowMore', { count })),
      order: pluralForms((count) => translate('accessibilityOrderCount', { count })),
      passedCriteria: pluralForms((count) => translate('accessibilityPassedCriteria', { count })),
    },
    rules: {
      'image-alt': { title: translate('accessibilityRuleImageAlt'), help: translate('accessibilityRuleImageAltHelp') },
      'input-image-alt': { title: translate('accessibilityRuleInputImageAlt'), help: translate('accessibilityRuleInputImageAltHelp') },
      'role-img-alt': { title: translate('accessibilityRuleRoleImgAlt'), help: translate('accessibilityRuleRoleImgAltHelp') },
      'svg-img-alt': { title: translate('accessibilityRuleSvgImgAlt'), help: translate('accessibilityRuleSvgImgAltHelp') },
      'button-name': { title: translate('accessibilityRuleButtonName'), help: translate('accessibilityRuleButtonNameHelp') },
      'link-name': { title: translate('accessibilityRuleLinkName'), help: translate('accessibilityRuleLinkNameHelp') },
      label: { title: translate('accessibilityRuleLabel'), help: translate('accessibilityRuleLabelHelp') },
      'select-name': { title: translate('accessibilityRuleSelectName'), help: translate('accessibilityRuleSelectNameHelp') },
      'color-contrast': { title: translate('accessibilityRuleColorContrast'), help: translate('accessibilityRuleColorContrastHelp') },
      'link-in-text-block': { title: translate('accessibilityRuleLinkInTextBlock'), help: translate('accessibilityRuleLinkInTextBlockHelp') },
      'heading-order': { title: translate('accessibilityRuleHeadingOrder'), help: translate('accessibilityRuleHeadingOrderHelp') },
      'page-has-heading-one': { title: translate('accessibilityRulePageHasHeadingOne'), help: translate('accessibilityRulePageHasHeadingOneHelp') },
      'empty-heading': { title: translate('accessibilityRuleEmptyHeading'), help: translate('accessibilityRuleEmptyHeadingHelp') },
      'html-has-lang': { title: translate('accessibilityRuleHtmlHasLang'), help: translate('accessibilityRuleHtmlHasLangHelp') },
      'html-lang-valid': { title: translate('accessibilityRuleHtmlLangValid'), help: translate('accessibilityRuleHtmlLangValidHelp') },
      'document-title': { title: translate('accessibilityRuleDocumentTitle'), help: translate('accessibilityRuleDocumentTitleHelp') },
      'duplicate-id-aria': { title: translate('accessibilityRuleDuplicateIdAria'), help: translate('accessibilityRuleDuplicateIdAriaHelp') },
      'aria-valid-attr': { title: translate('accessibilityRuleAriaValidAttr'), help: translate('accessibilityRuleAriaValidAttrHelp') },
      'aria-valid-attr-value': { title: translate('accessibilityRuleAriaValidAttrValue'), help: translate('accessibilityRuleAriaValidAttrValueHelp') },
      'aria-roles': { title: translate('accessibilityRuleAriaRoles'), help: translate('accessibilityRuleAriaRolesHelp') },
      'aria-allowed-attr': { title: translate('accessibilityRuleAriaAllowedAttr'), help: translate('accessibilityRuleAriaAllowedAttrHelp') },
      'aria-required-attr': { title: translate('accessibilityRuleAriaRequiredAttr'), help: translate('accessibilityRuleAriaRequiredAttrHelp') },
      'aria-hidden-focus': { title: translate('accessibilityRuleAriaHiddenFocus'), help: translate('accessibilityRuleAriaHiddenFocusHelp') },
      'nested-interactive': { title: translate('accessibilityRuleNestedInteractive'), help: translate('accessibilityRuleNestedInteractiveHelp') },
      tabindex: { title: translate('accessibilityRuleTabindex'), help: translate('accessibilityRuleTabindexHelp') },
      'landmark-one-main': { title: translate('accessibilityRuleLandmarkOneMain'), help: translate('accessibilityRuleLandmarkOneMainHelp') },
      region: { title: translate('accessibilityRuleRegion'), help: translate('accessibilityRuleRegionHelp') },
      bypass: { title: translate('accessibilityRuleBypass'), help: translate('accessibilityRuleBypassHelp') },
      'meta-viewport': { title: translate('accessibilityRuleMetaViewport'), help: translate('accessibilityRuleMetaViewportHelp') },
      'no-autoplay-audio': { title: translate('accessibilityRuleNoAutoplayAudio'), help: translate('accessibilityRuleNoAutoplayAudioHelp') },
      'video-caption': { title: translate('accessibilityRuleVideoCaption'), help: translate('accessibilityRuleVideoCaptionHelp') },
      list: { title: translate('accessibilityRuleList'), help: translate('accessibilityRuleListHelp') },
      listitem: { title: translate('accessibilityRuleListitem'), help: translate('accessibilityRuleListitemHelp') },
      'frame-title': { title: translate('accessibilityRuleFrameTitle'), help: translate('accessibilityRuleFrameTitleHelp') },
      'target-size': { title: translate('accessibilityRuleTargetSize'), help: translate('accessibilityRuleTargetSizeHelp') },
      'tab-order': { title: translate('accessibilityRuleTabOrder'), help: translate('accessibilityRuleTabOrderHelp') },
      'focus-visible': { title: translate('accessibilityRuleFocusVisible'), help: translate('accessibilityRuleFocusVisibleHelp') },
      'keyboard-unreachable': { title: translate('accessibilityRuleKeyboardUnreachable'), help: translate('accessibilityRuleKeyboardUnreachableHelp') },
      'keyboard-trap': { title: translate('accessibilityRuleKeyboardTrap'), help: translate('accessibilityRuleKeyboardTrapHelp') },
      'focus-indicator-contrast': { title: translate('accessibilityRuleFocusIndicatorContrast'), help: translate('accessibilityRuleFocusIndicatorContrastHelp') },
      'focus-appearance': { title: translate('accessibilityRuleFocusAppearance'), help: translate('accessibilityRuleFocusAppearanceHelp') },
      'focus-obscured': { title: translate('accessibilityRuleFocusObscured'), help: translate('accessibilityRuleFocusObscuredHelp') },
      'focus-obscured-partly': { title: translate('accessibilityRuleFocusObscuredPartly'), help: translate('accessibilityRuleFocusObscuredPartlyHelp') },
      'modal-focus-inside': { title: translate('accessibilityRuleModalFocusInside'), help: translate('accessibilityRuleModalFocusInsideHelp') },
      'modal-focus-trap': { title: translate('accessibilityRuleModalFocusTrap'), help: translate('accessibilityRuleModalFocusTrapHelp') },
      'modal-background': { title: translate('accessibilityRuleModalBackground'), help: translate('accessibilityRuleModalBackgroundHelp') },
      'modal-name': { title: translate('accessibilityRuleModalName'), help: translate('accessibilityRuleModalNameHelp') },
      'modal-review': { title: translate('accessibilityRuleModalReview'), help: translate('accessibilityRuleModalReviewHelp') },
      'non-text-contrast': { title: translate('accessibilityRuleNonTextContrast'), help: translate('accessibilityRuleNonTextContrastHelp') },
      'motion-no-pause': { title: translate('accessibilityRuleMotionNoPause'), help: translate('accessibilityRuleMotionNoPauseHelp') },
      'carousel-review': { title: translate('accessibilityRuleCarouselReview'), help: translate('accessibilityRuleCarouselReviewHelp') },
      'reduced-motion': { title: translate('accessibilityRuleReducedMotion'), help: translate('accessibilityRuleReducedMotionHelp') },
      'skip-link-broken': { title: translate('accessibilityRuleSkipLinkBroken'), help: translate('accessibilityRuleSkipLinkBrokenHelp') },
      'skip-link-hidden': { title: translate('accessibilityRuleSkipLinkHidden'), help: translate('accessibilityRuleSkipLinkHiddenHelp') },
      'skip-link-missing': { title: translate('accessibilityRuleSkipLinkMissing'), help: translate('accessibilityRuleSkipLinkMissingHelp') },
      'target-size-enhanced': { title: translate('accessibilityRuleTargetSizeEnhanced'), help: translate('accessibilityRuleTargetSizeEnhancedHelp') },
      'text-spacing': { title: translate('accessibilityRuleTextSpacing'), help: translate('accessibilityRuleTextSpacingHelp') },
      reflow: { title: translate('accessibilityRuleReflow'), help: translate('accessibilityRuleReflowHelp') },
      'autocomplete-missing': { title: translate('accessibilityRuleAutocompleteMissing'), help: translate('accessibilityRuleAutocompleteMissingHelp') },
    },
    ...pageDirection(),
  };
}

// ---------------------------------------------------------- the Form filler page tool (form-filler.js)
// The fake data (utils/vendor/faker.js and utils/form-data.js), the fields' rules (utils/form-fields.js) and the panel are put in the page's top frame
// only when the tool runs; the saved sets (utils/form-sets.js) are kept here.
const canFillForms = (tab) => !!tab && Number.isInteger(tab.id) && INJECTABLE.test(tab.url || '') && !ownPage(tab.url);
const FORM_COMMANDS = Object.freeze(['toggle', 'fill', 'clear', 'set']);
/**
 * What the Form filler is asked to do (from the switcher's message): 'toggle' (open, filling when its setting says so, or
 * close), 'fill' (`invalid`: values that break the fields' rules), 'clear', or 'set' (put back the saved set `setId`).
 */
function formFillerCommand(message) {
  const command = message && FORM_COMMANDS.includes(message.command) ? message.command : 'toggle';
  return { command, invalid: command === 'fill' && message.invalid === true, setId: command === 'set' && isFormSetId(message.setId) ? message.setId : '' };
}
// (runs in the page) The Form filler there does what it is asked: false when the page has none yet.
function runFormFiller(setup) {
  const api = window.__tabazingFormFiller;
  if (!api || !api.alive()) return false;
  api.run(setup);
  return true;
}
// The Form filler page tool, in the page: it opens (or closes), or fills, clears or puts back a set at once.
async function formFillerInPage(tab, say, { command = 'toggle', invalid = false, setId = '' } = {}) {
  await loadLang();
  if (!canFillForms(tab)) { say(translate('pageToolsCantRun')); return null; }
  const target = { tabId: tab.id, frameIds: [0] };
  try {
    const setup = { ...(await formFillerSetup(tab)), command, invalid, setId };
    const ran = async () => ((await chrome.scripting.executeScript({ target, func: runFormFiller, args: [setup] })) || [])[0]?.result === true;
    if (await ran()) return null;
    await chrome.scripting.executeScript({ target, files: ['utils/vendor/faker.js', 'utils/form-data.js', 'utils/form-fields.js', 'utils/draggable.js', 'utils/page-tool-ui.js', 'form-filler.js'] });
    if (await ran()) return null;
  } catch { /* (a page that takes no scripts) */ }
  say(translate('pageToolsCantRun'));
  return null;
}
/**
 * What form-filler.js needs: its texts in the language of Windowful tabs (their {placeholders} filled in by the page), the
 * page's saved sets, the settings, and whether the tab is in a private window (nothing is saved there).
 */
async function formFillerSetup(tab) {
  await loadLang();
  const data = await getFormSets();
  return {
    texts: {
      title: translate('pageToolFormFiller'), close: translate('actionClose'), dock: translate('accessibilityDock'), move: translate('popupMove'), moveTip: translate('popupMoveTip'), fill: translate('formFillerFill'), clear: translate('formFillerClear'),
      invalid: translate('formFillerInvalid'), invalidHint: translate('formFillerInvalidHint'), options: translate('formFillerOptions'), fillOnOpen: translate('formFillerFillOnOpen'),
      scope: translate('formFillerScope'), wholePage: translate('formFillerWholePage'), formNumber: translate('formFillerFormNumber', { number: '{number}' }),
      locale: translate('formFillerLocale'), localeAuto: translate('formFillerLocaleAuto'), seed: translate('formFillerSeed'), seedPlaceholder: translate('formFillerSeedPlaceholder'),
      seedHint: translate('formFillerSeedHint'), sets: translate('formFillerSets'), noSets: translate('formFillerNoSets'), noSetsHint: translate('formFillerNoSetsHint'),
      saveAs: translate('formFillerSaveAs'), name: translate('formFillerName'), namePlaceholder: translate('formFillerNamePlaceholder'), everyPage: translate('formFillerEveryPage'),
      includePasswords: translate('formFillerIncludePasswords'), passwordsWarning: translate('formFillerPasswordsWarning'), digit: translate('formFillerDigit'),
      digitHint: translate('formFillerDigitHint'), noDigit: translate('formFillerNoDigit'), pages: translate('formFillerPages'), pagesHint: translate('formFillerPagesHint'),
      fields: translate('formFillerFields'), value: translate('formFillerValue'), removeField: translate('formFillerRemoveField'), ticked: translate('formFillerTicked'),
      notTicked: translate('formFillerNotTicked'), save: translate('formFillerSave'), cancel: translate('cancel'), apply: translate('formFillerApply', { name: '{name}' }),
      edit: translate('formFillerEdit'), duplicate: translate('formFillerDuplicate'), remove: translate('formFillerDelete'), undo: translate('undo'),
      private: translate('formFillerPrivate'), nothingToFill: translate('formFillerNothingToFill'), nothingToSave: translate('formFillerNothingToSave'),
      saved: translate('formFillerSaved', { name: '{name}' }), deleted: translate('formFillerDeleted', { name: '{name}' }),
    },
    plurals: {
      filled: pluralForms((count) => translate('formFillerFilled', { count })),
      filledInvalid: pluralForms((count) => translate('formFillerFilledInvalid', { count })),
      cleared: pluralForms((count) => translate('formFillerCleared', { count })),
      applied: pluralForms((count) => translate('formFillerApplied', { count, name: '{name}' })),
      missing: pluralForms((count) => translate('formFillerMissing', { count })),
      skippedFrames: pluralForms((count) => translate('formFillerSkippedFrames', { count })),
      fields: pluralForms((count) => translate('formFillerFieldsCount', { count })),
    },
    sets: setsForUrl(data.sets, tab.url || ''), options: data.options, private: !!tab.incognito,
    ...pageDirection(),
  };
}
/**
 * What a page's form-filler.js asks, about the page its tab shows: 'save' a new set ({ name, everyPage, passwords, digit,
 * fields }), 'update' one ({ id, name, path, digit, fields }), 'duplicate', 'remove' (answered with it too, for its Undo)
 * or 'restore' it ({ set }: Undo), or change the settings ('options': { options }). Only the sets of the page's own site;
 * in a private window nothing is kept. Each is answered with the page's sets ({ sets }).
 */
async function formFillerFromPage(tab, message) {
  const url = tab.url || '';
  const origin = formOrigin(url);
  const answer = async (extra = {}) => ({ sets: setsForUrl((await getFormSets()).sets, url), ...extra });
  if (tab.incognito || !origin) return answer({ private: !!tab.incognito });
  const own = async (id) => isFormSetId(id) && (await getFormSets()).sets.some((set) => set.id === id && set.origin === origin);
  switch (message.action) {
    case 'save': {
      const set = await addFormSet(url, { name: message.name, everyPage: message.everyPage === true, passwords: message.passwords === true, digit: Number(message.digit) || 0, fields: message.fields });
      return answer({ saved: set ? set.id : '' });
    }
    case 'update': {
      if (!(await own(message.id))) return answer();
      const patch = {};
      for (const key of ['name', 'path', 'digit', 'fields']) if (key in message) patch[key] = message[key];
      const set = await editFormSet(message.id, patch);
      return answer({ saved: set ? set.id : '' });
    }
    case 'duplicate': {
      if (!(await own(message.id))) return answer();
      await loadLang();
      const original = (await getFormSets()).sets.find((set) => set.id === message.id);
      const copy = await duplicateFormSet(message.id, translate('formFillerCopyOf', { name: original.name }));
      return answer({ saved: copy ? copy.id : '' });
    }
    case 'remove': {
      if (!(await own(message.id))) return answer();
      return answer({ removed: await removeFormSet(message.id) });
    }
    case 'restore': {
      if (!message.set || typeof message.set !== 'object' || message.set.origin !== origin) return answer();
      const set = await restoreFormSet(message.set);
      return answer({ saved: set ? set.id : '' });
    }
    case 'options': return answer({ options: await setFormOptions(message.options) });
    default: return answer();
  }
}

// ---------------------------------------------------------- Site CSS & JS (site-code.js, the manager page)
// The rules are kept here (utils/site-code.js) and put in pages by utils/site-code-scripts.js, again whenever they change,
// scripts are allowed or not, or the extension starts. The editor (utils/code-editor.js, acorn for JS's syntax errors) and its
// panel are put in a page's top frame only when the tool runs.
const canHaveSiteCode = (tab) => !!tab && Number.isInteger(tab.id) && canHaveRules(tab.url || '') && !ownPage(tab.url);
const SITE_CODE_FILES = Object.freeze(['utils/site-code-match.js', 'utils/vendor/acorn.js', 'utils/code-editor.js', 'utils/draggable.js', 'utils/page-tool-ui.js', 'site-css.js', 'site-code.js']);
const syncSiteCodeSoon = (options) => syncSiteCode(options).catch(() => {});
chrome.storage.onChanged.addListener((changes, area) => { if (area === 'local' && (changes[KEY.SITE_CODE] || changes[KEY.HIDDEN_ELEMENTS])) syncSiteCodeSoon({ inject: true }); });
chrome.runtime.onStartup.addListener(() => syncSiteCodeSoon());
chrome.runtime.onInstalled.addListener(() => syncSiteCodeSoon({ inject: true })); // (an update: the open pages get the CSS of the new version's script)
// What a rule's script reports (an error it threw): the event is there once scripts are allowed (or the browser has it anyway).
let hearingUserScripts = false;
function listenToUserScripts() {
  if (hearingUserScripts || !chrome.runtime.onUserScriptMessage) return;
  hearingUserScripts = true;
  chrome.runtime.onUserScriptMessage.addListener((message, sender) => { noteSiteCodeError(message, sender).catch(() => {}); });
}
listenToUserScripts();
chrome.permissions.onAdded.addListener((permissions) => {
  if (!(permissions.permissions || []).includes('userScripts')) return;
  listenToUserScripts();
  syncSiteCodeSoon();
});
chrome.permissions.onRemoved.addListener((permissions) => { if ((permissions.permissions || []).includes('userScripts')) syncSiteCodeSoon(); });

// (runs in the page) The panel there opens (or closes) with its setup: false when the page has none yet.
function runSiteCode(setup) {
  const api = window.__tabazingSiteCode;
  if (!api || !api.alive()) return false;
  api.run(setup);
  return true;
}
/** The Site CSS & JS page tool in `tab`: it opens (or closes); `editId`: on that rule's editor, `command` 'new': on a new rule's. */
async function siteCodeInPage(tab, say, { editId = '', command = '' } = {}) {
  await loadLang();
  if (!canHaveSiteCode(tab)) { say(translate('pageToolsCantRun')); return null; }
  const target = { tabId: tab.id, frameIds: [0] };
  try {
    const setup = { ...(await siteCodeSetup(tab, editId)), editId: isRuleId(editId) ? editId : '', command: command === 'new' ? 'new' : '' };
    const ran = async () => ((await chrome.scripting.executeScript({ target, func: runSiteCode, args: [setup] })) || [])[0]?.result === true;
    if (await ran()) return null;
    await chrome.scripting.executeScript({ target, files: SITE_CODE_FILES });
    if (await ran()) return null;
  } catch { /* (a page that takes no scripts) */ }
  say(translate('pageToolsCantRun'));
  return null;
}
/** What the panel shows of a tab's page: the rules that apply to it (and `editId`'s, to edit), whether scripts can run, their errors. */
async function siteCodeState(tab, editId = '') {
  const [{ rules }, status, errors, hidden] = await Promise.all([getSiteCode(), siteCodeStatus(), siteCodeErrors(), getHiddenElements()]);
  const shown = rulesForUrl(rules, tab.url || '');
  const edited = editId && !shown.some((rule) => rule.id === editId) ? rules.find((rule) => rule.id === editId) : null;
  // (and the elements kept hidden on the page's site: its own and its pages')
  return { rules: edited ? [...shown, edited] : shown, status, errors, hidden: tab.incognito ? [] : hiddenRulesForSite(hidden.rules, tab.url || '') };
}
// `text(value)` for each of `values`, as { value: text }.
const textsFor = (values, text) => Object.fromEntries(values.map((value) => [value, text(value)]));
/** What site-code.js needs: its texts in the language of Windowful tabs (their {placeholders} filled in by the page), and the page's state. */
async function siteCodeSetup(tab, editId = '') {
  await loadLang();
  const scopes = ['site', 'page', 'pattern', 'regex'];
  const runAt = textsFor(['start', 'end', 'idle'], (when) => translate('siteCodeRunAtOption', { when }));
  const worlds = textsFor(['isolated', 'page'], (world) => translate('siteCodeWorldOption', { world }));
  const worldHints = textsFor(['isolated', 'page'], (world) => translate('siteCodeWorldHint', { world }));
  return {
    texts: {
      title: translate('pageToolSiteCode'), allRules: translate('siteCodeAllRules'), dock: translate('accessibilityDock'), close: translate('actionClose'),
      onThisPage: translate('siteCodeOnThisPage'), empty: translate('siteCodeEmpty'), emptyHint: translate('siteCodeEmptyHint'), newRule: translate('siteCodeNewRule'),
      back: translate('back'), name: translate('siteCodeName'), namePlaceholder: translate('siteCodeNamePlaceholder'), enabled: translate('siteCodeEnabled'),
      duplicate: translate('siteCodeDuplicate'), remove: translate('siteCodeDelete'), appliesTo: translate('siteCodeAppliesTo'),
      scopes: textsFor(scopes, (scope) => translate('siteCodeScope', { scope })), targetHints: textsFor(scopes, (scope) => translate('siteCodeTargetHint', { scope })),
      targetProblems: textsFor([...scopes, 'scope'], (problem) => translate('siteCodeTargetProblem', { problem })), regexProblem: translate('siteCodeRegexProblem', { message: '{message}' }),
      matchesHere: translate('siteCodeMatchesHere'), notHere: translate('siteCodeNotHere'), tryLink: translate('siteCodeTryLink'), tryPlaceholder: translate('siteCodeTryPlaceholder'),
      tryYes: translate('siteCodeTryYes'), tryNo: translate('siteCodeTryNo'), css: translate('siteCodeCss'), js: translate('siteCodeJs'), live: translate('siteCodeLive'),
      cssPlaceholder: translate('siteCodeCssPlaceholder'), jsPlaceholder: translate('siteCodeJsPlaceholder'),
      setupTitle: translate('siteCodeSetupTitle'), setupText: translate('siteCodeSetupText'), switchTitle: translate('siteCodeSwitchTitle'), switchText: translate('siteCodeSwitchText'),
      setupButton: translate('siteCodeSetupButton'), warning: translate('siteCodeWarning'), runAt: translate('siteCodeRunAt'),
      runAtOptions: { document_start: runAt.start, document_end: runAt.end, document_idle: runAt.idle }, world: translate('siteCodeWorld'),
      worldOptions: { USER_SCRIPT: worlds.isolated, MAIN: worlds.page }, worldHints: { USER_SCRIPT: worldHints.isolated, MAIN: worldHints.page },
      keys: translate('siteCodeKeys'), save: translate('siteCodeSave'), saveTitle: translate('siteCodeSaveTitle'), discard: translate('siteCodeDiscard'),
      runNow: translate('siteCodeRunNow'), runNowHint: translate('siteCodeRunNowHint'), runReload: translate('siteCodeRunReload'), reload: translate('siteCodeReload'),
      ran: translate('siteCodeRan'), runFailed: translate('siteCodeRunFailed'), unsaved: translate('siteCodeUnsaved'), keepEditing: translate('siteCodeKeepEditing'),
      undo: translate('undo'), saved: translate('siteCodeSaved', { name: '{name}' }), deleted: translate('siteCodeDeleted', { name: '{name}' }),
      saveFailed: translate('siteCodeSaveFailed'), toggleRule: translate('siteCodeToggleRule', { name: '{name}' }),
      problemLine: translate('siteCodeProblemLine', { line: '{line}', message: '{message}' }),
      cssProblems: textsFor(['comment', 'string', 'brace', 'block', 'colon', 'property', 'value'], (kind) => translate('siteCodeCssProblem', { kind, name: '{name}' })),
      runtimeError: translate('siteCodeRuntimeError', { message: '{message}' }), runtimeErrorLine: translate('siteCodeRuntimeErrorLine', { line: '{line}', message: '{message}' }),
      find: translate('siteCodeFind'), findPrevious: translate('jsonViewerPrevious'), findNext: translate('jsonViewerNext'), findClose: translate('actionClose'),
      findNone: translate('jsonViewerNoMatches'), findCount: translate('jsonViewerMatchCount', { current: '{current}', total: '{total}' }),
      move: translate('popupMove'), moveTip: translate('popupMoveTip'),
      hiddenTitle: translate('siteCodeHiddenTitle'), hiddenHint: translate('siteCodeHiddenHint'), hiddenScopes: textsFor(['site', 'page'], (scope) => translate('pageToolsHideScopeOption', { scope })),
      hiddenAt: translate('siteCodeHiddenAt', { time: '{time}' }), hiddenNotFound: translate('siteCodeHiddenNotFound'), hiddenToggle: translate('siteCodeHiddenToggle', { name: '{name}' }),
      hiddenEdit: translate('siteCodeHiddenEdit'), hiddenRemove: translate('siteCodeHiddenRemove'), hiddenRemoveAll: translate('siteCodeHiddenRemoveAll'),
      hiddenBadSelector: translate('siteCodeHiddenBadSelector'), hiddenSave: translate('siteCodeSave'), hiddenCancel: translate('cancel'),
    },
    ...(await siteCodeState(tab, editId)),
    ...pageDirection(),
  };
}
/**
 * What a page's site-code.js asks, about the page its tab shows: its 'state'; 'save' a rule (new, or changed), 'toggle' one
 * ({ id, enabled }), 'remove' one (answered with it too, for its Undo) or 'restore' it ({ rule, index }: Undo), 'duplicate'
 * one; 'run' a rule's script ({ rule, js }) on the page now; open the manager ('manager'), on allowing scripts ('setup');
 * the elements kept hidden on the site: 'hidden-toggle' ({ id, enabled }), 'hidden-edit' ({ id, selector }), 'hidden-remove'
 * ({ id }), 'hidden-remove-site'.
 * Each is answered with the page's state (siteCodeState) and what was done; what pages get is brought up to date first.
 */
async function siteCodeFromPage(tab, message) {
  const answer = async (extra = {}) => ({ ...(await siteCodeState(tab)), ...extra });
  const changed = async (extra) => { await syncSiteCode({ inject: true }).catch(() => {}); return answer(extra); };
  const given = message.rule && typeof message.rule === 'object' && !Array.isArray(message.rule) ? message.rule : null;
  switch (message.action) {
    case 'state':
      syncSiteCodeSoon(); // (mending what is missing: scripts allowed while the browser didn't say so)
      return answer();
    case 'save': {
      if (!given) return answer();
      // (the page it was last saved on, to open it from the manager; none from a private window)
      const rule = await saveRule({ ...given, url: tab.incognito ? given.url : withoutHash(tab.url || '') });
      if (rule) await clearSiteCodeError(rule.id);
      return changed({ rule });
    }
    case 'toggle': return changed({ rule: await setRuleEnabled(message.id, message.enabled === true) });
    case 'remove': return changed({ removed: await removeRule(message.id) });
    case 'restore': return changed({ rule: given ? await restoreRule(given, Number.isInteger(message.index) ? message.index : Infinity) : null });
    case 'duplicate': {
      const original = (await getSiteCode()).rules.find((rule) => rule.id === message.id);
      if (!original) return answer();
      await loadLang();
      return changed({ rule: await duplicateRule(original.id, translate('siteCodeCopyName', { name: original.name })) });
    }
    case 'run': {
      const rule = given && cleanRule({ ...given, id: isRuleId(given.id) ? given.id : DRAFT_RULE_ID });
      if (!rule) return { ok: false, reason: 'failed' };
      await clearSiteCodeError(rule.id);
      return { ...(await runSiteCodeNow(tab.id, rule, typeof message.js === 'string' ? message.js.slice(0, LIMITS.SITE_CODE_TEXT_MAX) : rule.js)), ...(await answer()) };
    }
    case 'setup': return { ok: !!(await openSiteCodeManager(tab, '#setup').catch(() => null)) };
    case 'manager': return { ok: !!(await openSiteCodeManager(tab).catch(() => null)) };
    // The elements kept hidden on the page's site ({ id }; the rules of another site aren't the page's to change).
    case 'hidden-toggle': return (await ownHidden(tab, message.id)) ? changed({ hiddenRule: await setHiddenEnabled(message.id, message.enabled === true) }) : answer();
    case 'hidden-remove': return (await ownHidden(tab, message.id)) ? changed({ removed: await removeHidden([message.id]) }) : answer();
    case 'hidden-edit': {
      if (!(await ownHidden(tab, message.id))) return answer();
      const rule = await editHiddenSelector(message.id, message.selector);
      return rule ? changed({ hiddenRule: rule }) : answer({ ok: false });
    }
    case 'hidden-remove-site': return tab.incognito ? answer() : changed({ removed: await removeHiddenForSite(tab.url || '') });
    default: return answer();
  }
}
/** Whether hidden-elements rule `id` is kept for `tab`'s site. */
const ownHidden = async (tab, id) => !tab.incognito && typeof id === 'string' && hiddenRulesForSite((await getHiddenElements()).rules, tab.url || '').some((rule) => rule.id === id);
/** The manager page: the one open already (shown at `hash`), else a new one next to `tab`; brought to the front. Resolves to its tab. */
async function openSiteCodeManager(tab, hash = '') {
  const page = chrome.runtime.getURL(SITE_CODE_PAGE), url = page + hash;
  const open = (await chrome.tabs.query({}).catch(() => [])).find((other) => (other.url || other.pendingUrl || '').split('#')[0] === page);
  if (open) {
    await chrome.tabs.update(open.id, { active: true, ...(hash ? { url } : {}) });
    await chrome.windows.update(open.windowId, { focused: true }).catch(() => {});
    return open;
  }
  if (opensOutsidePrivate(url, tab && tab.incognito)) return ((await chrome.windows.create({ url, focused: true })).tabs || [])[0] || null;
  return chrome.tabs.create({ url, active: true, ...(tab && Number.isInteger(tab.index) ? { windowId: tab.windowId, index: tab.index + 1, openerTabId: tab.id } : {}) });
}
/**
 * The manager's 'edit': a rule's editor, on a page it applies to: an open one (not private), else the page it was saved on or
 * one it applies to, opened. Resolves to { ok }.
 */
async function editSiteCodeRule(id) {
  const rule = (await getSiteCode()).rules.find((item) => item.id === id);
  if (!rule) return { ok: false };
  let tab = (await chrome.tabs.query({}).catch(() => [])).find((other) => !other.incognito && !other.discarded && canHaveRules(other.url || '') && siteCodeRuleMatches(rule, other.url));
  if (tab) {
    await chrome.tabs.update(tab.id, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
  } else {
    const url = rule.url || openableUrl(rule);
    if (!url) return { ok: false };
    tab = await chrome.tabs.create({ url, active: true }).catch(() => null);
    if (!tab) return { ok: false };
    await tabLoaded(tab.id);
    tab = await chrome.tabs.get(tab.id).catch(() => null);
    if (!tab) return { ok: false };
    await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
  }
  await siteCodeInPage(tab, (text) => pageToast(tab.id, text), { editId: rule.id });
  return { ok: true };
}
/** What the manager page asks: whether scripts can run, and their errors ('status'); 'sync' (scripts were allowed); 'edit' a rule. */
async function siteCodeFromManager(message) {
  switch (message.action) {
    case 'status': {
      listenToUserScripts();
      const [status, errors] = await Promise.all([siteCodeStatus(), siteCodeErrors()]);
      return { status, errors };
    }
    case 'sync':
      listenToUserScripts();
      await syncSiteCode({ inject: true }).catch(() => {});
      return { ok: true, status: await siteCodeStatus() };
    case 'edit': return isRuleId(message.id) ? editSiteCodeRule(message.id) : { ok: false };
    default: return null;
  }
}

// ---------------------------------------------------------- Request rules and throttling (utils/request-rules.js, utils/throttling.js)
// The rules are registered with the browser (utils/request-rules-sync.js) whenever they change, and when the extension starts
// (nothing is done when the browser has them already); a tab's rules go with the tab, and when the browser starts again (its
// tabs have new ids). The requests rules acted on are counted as webRequest sees them. A throttled tab is forgotten when it
// closes or the debugger is detached (Chrome's bar closed). Firefox answers mocks from webRequest (listenForMocksAtStart).
const syncRequestRulesSoon = () => syncRequestRules().catch(() => {});
listenForMocksAtStart();
chrome.storage.onChanged.addListener((changes, area) => { if (area === 'local' && changes[KEY.REQUEST_RULES]) syncRequestRulesSoon(); });
chrome.runtime.onStartup.addListener(() => { forgetTabRules().catch(() => 0).then(syncRequestRulesSoon); });
chrome.runtime.onInstalled.addListener(() => syncRequestRulesSoon());
syncRequestRulesSoon();
chrome.tabs.onRemoved.addListener((tabId) => {
  forgetThrottled(tabId).catch(() => {});
  chrome.tabs.query({}).then((tabs) => forgetTabRules(new Set(tabs.map((tab) => tab.id).filter((id) => id !== tabId)))).catch(() => {});
});
chrome.webRequest.onBeforeRedirect.addListener((details) => { countRequest('redirect', details).catch(() => {}); }, { urls: ['<all_urls>'] });
chrome.webRequest.onErrorOccurred.addListener((details) => { countRequest('error', details).catch(() => {}); }, { urls: ['<all_urls>'] });
chrome.webRequest.onResponseStarted.addListener((details) => { countRequest('response', details).catch(() => {}); }, { urls: ['<all_urls>'] });
// chrome.debugger is there once its permission is given (optional, Chrome only).
let hearingDebugger = false;
function listenToDebugger() {
  if (hearingDebugger || !chrome.debugger || !chrome.debugger.onDetach) return;
  hearingDebugger = true;
  chrome.debugger.onDetach.addListener((source) => { if (Number.isInteger(source && source.tabId)) forgetThrottled(source.tabId).catch(() => {}); });
}
listenToDebugger();
chrome.permissions.onAdded.addListener((permissions) => { if ((permissions.permissions || []).includes('debugger')) listenToDebugger(); });
chrome.permissions.onRemoved.addListener((permissions) => { if ((permissions.permissions || []).includes('debugger')) chrome.storage.session.remove(KEY.THROTTLING).catch(() => {}); });

/** The Request rules page: the one open already (about `tabId`'s tab, when given), else a new one next to `tab`; brought to the
 * front, with a new rule to block `block` (an address) in its editor when given. Resolves to its tab. */
async function openRequestRules(tab, tabId = null, block = '') {
  const query = new URLSearchParams();
  if (Number.isInteger(tabId)) query.set('tab', String(tabId));
  if (block) query.set('block', block);
  const page = chrome.runtime.getURL(REQUEST_RULES_PAGE), url = page + (String(query) ? '?' + query : '');
  const open = (await chrome.tabs.query({}).catch(() => [])).find((other) => (other.url || other.pendingUrl || '').split(/[?#]/)[0] === page);
  if (open) {
    await chrome.tabs.update(open.id, { active: true, ...((Number.isInteger(tabId) || block) && (open.url || open.pendingUrl) !== url ? { url } : {}) });
    await chrome.windows.update(open.windowId, { focused: true }).catch(() => {});
    return open;
  }
  if (opensOutsidePrivate(url, tab && tab.incognito)) return ((await chrome.windows.create({ url, focused: true })).tabs || [])[0] || null;
  return chrome.tabs.create({ url, active: true, ...(tab && Number.isInteger(tab.index) ? { windowId: tab.windowId, index: tab.index + 1, openerTabId: tab.id } : {}) });
}
/**
 * What Request rules are asked. The switcher and the network inspector: open the page ('manager', for `tabId`), the tabs
 * throttled now ('throttled'), throttle a tab or stop ('throttle' with `settings`, 'unthrottle'). The page also: 'status'
 * (what the browser refused, the counts, the throttled tabs, whether throttling can be used), 'sync', 'validate' a rule
 * (checkRequestRule), 'clear-hits'.
 */
async function requestRulesMessage(message, sender) {
  const fromManager = isOwnUrl(sender.url, REQUEST_RULES_PAGE);
  if (!fromManager && !fromSwitcher(sender) && !isOwnUrl(sender.url, NETWORK_PAGE)) return null;
  const throttling = async () => ({ throttled: await throttledTabs(), available: THROTTLING_AVAILABLE, permission: await canThrottle() });
  switch (message.action) {
    case 'manager': {
      const tab = Number.isInteger(message.tabId) ? await chrome.tabs.get(message.tabId).catch(() => null) : null;
      const block = typeof message.block === 'string' && /^(?:https?|wss?):\/\//i.test(message.block) && message.block.length <= LIMITS.REQUEST_RULE_FILTER_MAX ? message.block : '';
      return { ok: !!(await openRequestRules(tab, tab && /^https?:/i.test(tab.url || '') ? tab.id : null, block).catch(() => null)) };
    }
    case 'throttled': return throttling();
    case 'throttle': return Number.isInteger(message.tabId) ? throttleTab(message.tabId, message.settings) : { ok: false };
    case 'unthrottle': return { ok: Number.isInteger(message.tabId) && await unthrottleTab(message.tabId) };
  }
  if (!fromManager) return null;
  switch (message.action) {
    case 'status': return { errors: await requestRuleErrors(), hits: await requestRuleHits(), ...(await throttling()) };
    case 'sync': return { ok: true, ...(await syncRequestRules()) };
    case 'validate': {
      const rule = cleanRequestRule({ ...(message.rule && typeof message.rule === 'object' ? message.rule : {}), id: 'check' });
      return rule ? checkRequestRule(rule) : { problems: [{ field: 'filter', problem: 'empty' }], message: '' };
    }
    case 'clear-hits': await clearRequestRuleHits(); return { ok: true };
    default: return null;
  }
}

// ---------------------------------------------------------- the JSON viewer (json-viewer.js)
// hotkey.js finds a raw JSON document (by its type, or a plain text that starts like one) and says so: only then are the
// viewer's rules and page put in its top frame, unless Settings turned the viewer off.
const canViewJson = (tab) => !!tab && Number.isInteger(tab.id) && INJECTABLE.test(tab.url || '') && !ownPage(tab.url);
async function showJsonViewer(tab) {
  if (!canViewJson(tab) || (preferencesKnown || await readPreferences()).jsonViewer === false) return false;
  await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [0] }, files: ['utils/json-viewer.js', 'utils/page-tool-ui.js', 'json-viewer.js'] });
  return true;
}
// A plural message as the page fills it in: its form for each plural category of the language, the count left as {count}.
function pluralForms(message) {
  const rules = new Intl.PluralRules(uiLang());
  const numbers = new Intl.NumberFormat(uiLang());
  const forms = {};
  for (let count = 0; count <= 200; count++) {
    const category = rules.select(count);
    if (!(category in forms)) forms[category] = message(count).replace(numbers.format(count), '{count}');
  }
  return forms;
}
// The texts json-viewer.js shows, in the language of Windowful tabs (their {placeholders} filled in by the page).
async function jsonViewerTexts() {
  await loadLang();
  const preferences = preferencesKnown || await readPreferences();
  return {
    texts: {
      tree: translate('jsonViewerTree'), raw: translate('jsonViewerRaw'), pretty: translate('jsonViewerPretty'), views: translate('jsonViewerViews'),
      treeLabel: translate('jsonViewerTreeLabel'), search: translate('jsonViewerSearch'), previous: translate('jsonViewerPrevious'), next: translate('jsonViewerNext'),
      onlyMatches: translate('jsonViewerOnlyMatches'), searching: translate('jsonViewerSearching'), noMatches: translate('jsonViewerNoMatches'),
      matchCount: translate('jsonViewerMatchCount', { current: '{current}', total: '{total}' }),
      expandAll: translate('jsonViewerExpandAll'), collapseAll: translate('jsonViewerCollapseAll'), level: translate('jsonViewerLevel'),
      levelOption: translate('jsonViewerLevelOption', { level: '{level}' }), expandedPartly: translate('jsonViewerExpandedPartly', { level: '{level}' }),
      wrap: translate('jsonViewerWrap'), copy: translate('jsonViewerCopy'), copyAll: translate('jsonViewerCopyAll'), save: translate('jsonViewerSave'),
      saveTitle: translate('jsonViewerSaveTitle'), copied: translate('jsonViewerCopied'), copyFailed: translate('jsonViewerCopyFailed'),
      copyValue: translate('jsonViewerCopyValue'), copyKey: translate('jsonViewerCopyKey'), copyPathJs: translate('jsonViewerCopyPathJs'),
      copyJsonPath: translate('jsonViewerCopyJsonPath'), copyJq: translate('jsonViewerCopyJq'), openLink: translate('jsonViewerOpenLink'),
      actions: translate('jsonViewerActions'), path: translate('jsonViewerPath'), showAll: translate('jsonViewerShowAll'), showLess: translate('jsonViewerShowLess'),
      invalid: translate('jsonViewerInvalid'),
      errorAt: translate('jsonViewerErrorAt', { found: '{found}', line: '{line}', column: '{column}' }),
      errorEnd: translate('jsonViewerErrorEnd', { line: '{line}', column: '{column}' }),
    },
    plurals: {
      keys: pluralForms((count) => translate('jsonViewerKeys', { count })),
      items: pluralForms((count) => translate('jsonViewerItems', { count })),
      more: pluralForms((count) => translate('jsonViewerShowMore', { count })),
    },
    accent: isAccent(preferences.accent) ? preferences.accent : DEFAULT_ACCENT,
    ...pageDirection(),
  };
}
async function jsonViewerFromPage(tab, message) {
  if (message.action === 'found') return { shown: await showJsonViewer(tab) };
  if (message.action === 'texts') return jsonViewerTexts();
  return {};
}

// ---------------------------------------------------------- the switcher framed in a page, in Firefox (utils/api-bridge.js)
// It has the APIs of a content script only, and hears nothing broadcast: through its port (only the switcher page may open
// one) this worker makes the calls it asks for (BRIDGED_CALLS, nothing else), passes on the events it listens to, and asks
// it what the switcher in a window hears as a message (MESSAGE.CYCLE).
const bridgePorts = new Set();
// The functions the switcher has run in pages (a function can't go by message: it is named).
const INJECTED = { pageMediaAction, pagePictureInPicture };
async function callBridged(path, args) {
  const dot = path.lastIndexOf('.');
  const namespacePath = path.slice(0, dot), method = path.slice(dot + 1);
  if (!Object.hasOwn(BRIDGED_CALLS, namespacePath) || !BRIDGED_CALLS[namespacePath].includes(method) || !Array.isArray(args)) throw new Error('not allowed: ' + path);
  const namespace = namespacePath.split('.').reduce((object, part) => object && object[part], chrome);
  if (!namespace || typeof namespace[method] !== 'function') throw new Error('not available: ' + path);
  if (path === 'scripting.executeScript') {
    const func = args[0] && INJECTED[args[0].func];
    if (!func) throw new Error('not allowed: that function');
    args = [{ ...args[0], func }];
  }
  return namespace[method](...args);
}
chrome.runtime.onConnect.addListener((port) => {
  if (port.name === PEEK_PORT) return linkPreviewPort(port); // (the link preview's page: utils/link-preview-tabs.js)
  if (port.name === RESPONSIVE_PORT) return responsivePort(port); // (the Responsive views page: utils/responsive-tabs.js)
  if (port.name !== BRIDGE_PORT || !port.sender || !fromSwitcher(port.sender)) return port.disconnect();
  bridgePorts.add(port);
  port.onMessage.addListener((message) => {
    if (!message || typeof message !== 'object') return;
    if (Number.isInteger(message.id) && typeof message.call === 'string') {
      callBridged(message.call, message.args)
        .then((result) => port.postMessage({ id: message.id, result: result === undefined ? null : result }))
        .catch((error) => port.postMessage({ id: message.id, error: String((error && error.message) || error) }));
    } else if (message.answer !== undefined) {
      const waiting = bridgeQuestions.get(message.answer);
      if (waiting) waiting(message.value);
    }
  });
  port.onDisconnect.addListener(() => bridgePorts.delete(port));
});
const bridgeQuestions = new Map(); // question id -> what takes an answer
let nextQuestion = 1;
// What the framed switchers answer `body`: the first answer that is { ok: true }, or null (none open, none answers in time).
function askBridged(body) {
  if (!bridgePorts.size) return Promise.resolve(null);
  return new Promise((resolve) => {
    let left = bridgePorts.size;
    const ids = [];
    const done = (value) => { ids.forEach((id) => bridgeQuestions.delete(id)); clearTimeout(timer); resolve(value); };
    const timer = setTimeout(() => done(null), 300);
    for (const port of bridgePorts) {
      const id = nextQuestion++;
      ids.push(id);
      bridgeQuestions.set(id, (value) => { if (value && value.ok) done(value); else if (--left === 0) done(null); });
      try { port.postMessage({ question: id, body }); } catch { if (--left === 0) done(null); }
    }
  });
}
// The events they listen to. Registered at once (a worker that starts again must have its listeners at the start).
if (IS_FIREFOX) {
  for (const name of BRIDGED_EVENTS) {
    const [namespace, event] = name.split('.');
    if (!chrome[namespace] || !chrome[namespace][event]) continue;
    chrome[namespace][event].addListener((...args) => {
      if (name === 'storage.onChanged' && args[1] !== 'session') return; // (the local area they hear themselves)
      for (const port of bridgePorts) { try { port.postMessage({ event: name, args }); } catch {} }
    });
  }
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || !message || typeof message !== 'object' || typeof message.type !== 'string') return;
  switch (message.type) {
    case MESSAGE.HOTKEY:
      // What a page's content script may ask for (with ALT_DOWN and MEDIA, which only concern its own tab).
      if (!fromContentScript(sender)) return;
      if (message.palette === true) trigger(0, sender.tab, 'key', false, true); // Alt+R: nothing else is taken from it
      else trigger(message.direction === -1 ? -1 : message.direction === 0 ? 0 : 1, sender.tab, 'key', message.hold === true);
      return;
    case MESSAGE.ALT_DOWN:
      if (fromContentScript(sender)) grabOnAlt(sender.tab).catch(() => {});
      return;
    case MESSAGE.LOOKUP: {
      // The command palette asks for today's exchange rates or the weather; the header's weather for places by name, and
      // for the forecast at one (the only things Windowful tabs fetches).
      if (!fromSwitcher(sender)) return;
      const lang = typeof message.lang === 'string' ? message.lang.slice(0, 5) : 'en';
      const text = (value) => (typeof value === 'string' && value.trim() && value.length <= 80 ? value.trim() : null);
      const place = message.what === 'forecast' ? cleanPlace(message.place) : null;
      const lookup = message.what === 'rates' ? exchangeRates()
        : message.what === 'weather' && text(message.place) ? weatherNow(message.place, lang)
          : message.what === 'places' && text(message.query) ? searchPlaces(text(message.query), lang)
            : place && (message.units === 'metric' || message.units === 'imperial') ? forecastAt(place, message.units, { keep: message.keep === true, refresh: message.refresh === true })
              : null;
      if (!lookup) return;
      lookup.then((answer) => respond({ ok: true, answer }), (error) => respond({ ok: false, error: String((error && error.message) || error) }));
      return true;
    }
    case MESSAGE.READY:
      if (!fromSwitcher(sender)) return;
      disarmWatchdog();
      // `palette` / `stay`: an Alt+R / Alt+E pressed while it loaded (only added when there was one); `show`: what was
      // asked to be shown meanwhile.
      respond({
        extra: opening ? Math.max(-20, Math.min(20, opening.extra)) : 0,
        ...(opening && opening.palette ? { palette: true } : {}), ...(opening && opening.stay ? { stay: true } : {}),
        ...(opening && opening.show ? { show: opening.show } : {}),
      });
      opening = null;
      return;
    case MESSAGE.SWEEP: {
      // Answer first (how many tabs need a picture), so the switcher can say "nothing to capture"
      // instead of closing for nothing; then run, and open the switcher again over the tab it came from.
      if (!fromSwitcher(sender)) return;
      const only = Array.isArray(message.tabIds) ? message.tabIds.filter(Number.isInteger).slice(0, LIMITS.SWEEP_MAX_TABS) : null;
      sweepJobs({ only }).then((jobs) => {
        respond({ n: jobs.length });
        if (!jobs.length) return;
        setTimeout(() => runSweep({ only })
          .then(() => reopenOver(Number.isInteger(message.reopen) ? message.reopen : null))
          .catch((error) => console.warn('[Windowful tabs] preview sweep failed:', error && error.message)), 150);
      }, () => respond({ n: 0 }));
      return true;
    }
    case MESSAGE.SLEEP: {
      // Tabs the user put to sleep in the switcher: unloaded once it has closed, so the switcher stays smooth.
      if (!fromSwitcher(sender) || !Array.isArray(message.tabIds)) return;
      const ids = message.tabIds.filter(Number.isInteger).slice(0, 500);
      setTimeout(async () => {
        for (const id of ids) {
          try { const tab = await chrome.tabs.get(id); if (!tab.active && !tab.discarded) await chrome.tabs.discard(id); } catch {}
        }
      }, 400);
      return;
    }
    case MESSAGE.CAPTURE_ONE:
      // One card's "Capture preview". If the tab is in the window the overlay sits in, showing it
      // closes the overlay; `reopen` then brings the switcher back over the original tab.
      if (!fromSwitcher(sender) || !Number.isInteger(message.tabId)) return;
      captureOne(message.tabId, Number.isInteger(message.reopen) ? message.reopen : null).then(respond, () => respond({ ok: false }));
      return true;
    case MESSAGE.SWEEP_CANCEL:
      if (isOwnUrl(sender.url, SWEEP_PAGE)) cancelSweep();
      return;
    case MESSAGE.MEDIA: {
      // What a frame plays (media-relay.js): only about the tab and frame it comes from, checked, kept in
      // memory for the switcher's player. A page can claim anything here, but only for itself.
      if (!fromContentScript(sender) || !Number.isInteger(sender.frameId) || sender.frameId < 0 || sender.tab.incognito) return;
      const state = parseMedia(message.state);
      if (state) setMedia(sender.tab.id, sender.frameId, state).catch(() => {});
      return;
    }
    case MESSAGE.PAGE_TEXT:
      // A page's own text, for searching inside pages: only its top frame's, only about its own tab.
      if (!fromContentScript(sender) || sender.frameId !== 0 || sender.tab.incognito || typeof message.text !== 'string') return;
      keepPageText(sender.tab.id, String(sender.url || sender.tab.url || ''), message.text.slice(0, LIMITS.PAGE_TEXT_MAX * 2))
        .then((wanted) => respond({ more: wanted }), () => respond({ more: true }));
      return true;
    case MESSAGE.PAGE_KEY:
      // A shortcut on a web page: only about the page's own tab.
      if (!fromContentScript(sender) || sender.tab.incognito || typeof message.action !== 'string') return;
      pageKeyAction(sender.tab, message).then((reply) => respond(reply || {}), () => respond({}));
      return true;
    case MESSAGE.PAGE_TOOLS:
      // The page tools: started by the switcher; what page-tools.js asks for its own tab.
      if (typeof message.action !== 'string') return;
      pageToolsMessage(message, sender).then((reply) => respond(reply || {}), () => respond({}));
      return true;
    case MESSAGE.LIVE_RELOAD:
      // Live reload: started, stopped and listed by the switcher; stopped by its own pill on the page.
      if (typeof message.action !== 'string') return;
      liveReloadMessage(message, sender).then((reply) => respond(reply || {}), () => respond({}));
      return true;
    case MESSAGE.SITE_DATA:
      // Site data: read, changed and deleted for the switcher's dialog, a web page's only (utils/site-data.js).
      if (!fromSwitcher(sender) || typeof message.action !== 'string') return;
      siteDataAction(message).then(respond, () => respond({ ok: false }));
      return true;
    case MESSAGE.PAGE_ERRORS:
      // Page errors: what error-relay.js passes on from its tab's top frame (checked, kept for that tab only); listed, turned
      // on and off and cleared by the switcher.
      if (typeof message.action !== 'string') return;
      if (fromSwitcher(sender)) { pageErrorsAction(message).then(respond, () => respond({ ok: false })); return true; }
      if (fromContentScript(sender) && sender.frameId === 0 && message.action === 'report') notePageErrors(sender.tab, sender.url, message.report).catch(() => {});
      return;
    case MESSAGE.LINK_CHECK:
      // Broken links: the switcher's dialog gathers a page's links, asks for each, outlines them (utils/link-check.js).
      if (!fromSwitcher(sender) || typeof message.action !== 'string') return;
      linkCheckAction(message).then(respond, () => respond({ ok: false }));
      return true;
    case MESSAGE.CHOICE:
      // The switcher's search: this result was chosen for these words (utils/choices.js).
      if (fromSwitcher(sender) && typeof message.typed === 'string' && typeof message.key === 'string' && message.key.length <= 2100) noteChoice(message.typed, message.key).catch(() => {});
      return;
    case MESSAGE.RELATED:
      if (!fromSwitcher(sender) || !Number.isInteger(message.tabId)) return;
      relatedTabs(message.tabId).then((related) => respond({ related }), () => respond({ related: [] }));
      return true;
    case MESSAGE.FIND_TEXT:
      // The switcher's search: the open tabs whose text has every word typed.
      if (!fromSwitcher(sender) || typeof message.query !== 'string') return;
      readPageTexts().then(() => respond({ found: findInPages(pageTexts.values(), message.query.slice(0, 200)) }), () => respond({ found: [] }));
      return true;
    case MESSAGE.WORKSPACE:
      // The switcher switches to a workspace, opens, closes or changes its tabs (utils/workspace-tabs.js).
      if (!fromSwitcher(sender) || typeof message.action !== 'string') return;
      workspaceFromSwitcher(message).then(respond, (error) => respond({ ok: false, error: String((error && error.message) || error) }));
      return true;
    case MESSAGE.MEDIA_FILES:
      // The switcher's media downloader: find, size up, download, deep search, record (utils/media-downloads.js); the download
      // manager page's question about a row resolved when it is downloaded.
      if (typeof message.action !== 'string') return;
      if (isOwnUrl(sender.url, DOWNLOAD_PAGE)) {
        downloadPageAction(message).then(respond, (error) => respond({ ok: false, error: String((error && error.message) || error) }));
        return true;
      }
      if (!fromSwitcher(sender)) return;
      if (message.action === 'edit-image') {
        // (the media downloader's Edit: its tab, for the cookies and the Referer)
        if (typeof message.url !== 'string' || !Number.isInteger(message.tabId)) return;
        chrome.tabs.get(message.tabId).then((tab) => editPicture(message.url, tab, 0, typeof message.name === 'string' ? message.name : ''))
          .then(() => respond({ ok: true }), () => respond({ ok: false }));
        return true;
      }
      mediaFilesAction(message).then(respond, (error) => respond({ ok: false, error: String((error && error.message) || error) }));
      return true;
    case MESSAGE.PHOTO_EDITOR:
      // The photo editor asks for the picture it was opened for (editPicture).
      if (!isOwnUrl(sender.url, PHOTO_EDITOR_PAGE) || message.action !== 'take') return;
      takePicture(message.key).then(respond, () => respond({ ok: false, reason: 'unreadable' }));
      return true;
    case MESSAGE.DOWNLOADS:
      // The download manager (its page, the switcher's list of downloads): a failed one tried again, one downloaded again;
      // its own downloads (one added, in turbo, planned) and auto-resume's "Resume all", "Retry failed" (utils/download-center.js).
      if (!isOwnUrl(sender.url, DOWNLOAD_PAGE) && !fromSwitcher(sender)) return;
      (async () => (await downloadCenterAction(message)) || downloadsAction(message))().then(respond, () => respond({ ok: false }));
      return true;
    case MESSAGE.TURBO_REPORT:
      // How the turbo downloads go, from the offscreen page running them (utils/turbo.js).
      if (isOwnUrl(sender.url, OFFSCREEN_PAGE) && message.report && typeof message.report === 'object') turboReport(message.report).catch(() => {});
      return;
    case MESSAGE.RECORD_REPORT:
      // How the live stream recordings go, from the offscreen page recording them (utils/recordings.js).
      if (isOwnUrl(sender.url, OFFSCREEN_PAGE) && message.report && typeof message.report === 'object') recordReport(message.report).catch(() => {});
      return;
    case MESSAGE.MEDIA_PAGE:
      // What a page's own player asked for (copy protection) or showed (subtitles) (media-hook.js, through media-relay.js).
      if (fromContentScript(sender) && Number.isInteger(sender.frameId)) notePageMedia(sender.tab.id, sender.frameId, message.report).catch(() => {});
      return;
    case MESSAGE.DOWNLOAD_TOAST_ACTION:
      // A button of a note about downloads on a page (download-toast.js).
      if (!fromContentScript(sender) || typeof message.action !== 'string') return;
      downloadNoteAction(message, sender.tab).catch(() => {});
      return;
    case MESSAGE.MEDIA_FOUND:
      // What a page's deep search found (media-relay.js): only about its own tab, and only while that tab's search is on.
      if (fromContentScript(sender) && Number.isInteger(sender.frameId)) noteFoundReport(sender.tab.id, sender.frameId, message.report).catch(() => {});
      return;
    case MESSAGE.MEDIA_CHECK:
      if (fromSwitcher(sender)) checkMedia().catch(() => {});
      return;
    case MESSAGE.USAGE:
      return usageMessage(message, sender, respond) || undefined;
    case MESSAGE.LINK_PREVIEW: {
      // The link preview (utils/link-preview-tabs.js): a page's frame opens one, its page shows it, the palette asks for one.
      // (What the page in a preview tells it, 'page', 'navigate', 'key', is for the preview's page alone.)
      if (typeof message.action !== 'string' || ['page', 'navigate', 'key'].includes(message.action)) return;
      const say = async (tabId, what, params) => { await loadLang(); if (what === 'off') pageToast(tabId, translate('pageToastPreviewOff', params)); };
      const answer = linkPreviewMessage(message, sender, say);
      answer.then((value) => respond(value === undefined ? { ok: false } : value), (error) => respond({ ok: false, error: String((error && error.message) || error) }));
      return true;
    }
    case MESSAGE.FLYOUT_DONE:
      if (fromContentScript(sender)) updateOnboard({ flyout: true }).catch(() => {});
      return;
    case MESSAGE.NUDGE:
      if (!fromContentScript(sender)) return;
      if (message.action === 'try') trigger(1, sender.tab);
      else if (message.action === 'never') updateNudge((x) => ({ ...x, never: true })).catch(() => {});
      return;
    case MESSAGE.FALLBACK: {
      // The overlay was drawn but Chrome never reported it visible, so it can't take clicks or keys (the
      // page covers it somehow). Take it away and show the switcher in its own window instead.
      if (!fromSwitcher(sender) || !overlayOpen || !sender.tab || sender.tab.id !== overlayOpen.tabId) return;
      const { tabId, window: browserWindow, context: launchContext } = overlayOpen;
      overlayOpen = null;
      disarmWatchdog();
      opening = null;
      (async () => {
        await dropOverlay(tabId);
        await clearOverlayTab();
        await openPopupWindow(browserWindow, await storeLaunch({ ...launchContext, hold: false, mode: 'window' }));
      })().catch(() => {});
      return;
    }
    case MESSAGE.CLOSED:
      if (!fromSwitcher(sender)) return;
      disarmWatchdog();
      opening = null;
      clearOverlayTab();
      // The switcher of the last launch (or of a worker before this one) has closed: none is open now.
      if (lastLaunch === null || message.launch === lastLaunch) switcherMayBeOpen = false;
      quietAt = Date.now(); // the switch Windowful tabs just made isn't the user cycling with Ctrl+Tab
      workspaceSwitcherClosed(currentPreferences, { sourceTabId: Number.isInteger(message.sourceTab) ? message.sourceTab : null, windowId: Number.isInteger(message.window) ? message.window : null }).catch(() => {}); // (what leaving the workspace it switched away from does)
      if (message.reason === 'cancel' && Number.isInteger(message.window)) {
        const state = openedIn && openedIn.id === message.window ? openedIn.state : WINDOW_STATES.includes(message.state) ? message.state : 'normal';
        restoreWindow(message.window, state);
        setTimeout(() => restoreWindow(message.window, state), 250); // after the OS acts on Alt+Esc
      } else if (!CLOSE_REASONS.includes(message.reason)) {
        console.warn('[Windowful tabs] unexpected close reason');
      }
      snippetSwitcherClosed(); // (a snippet chosen in its palette goes into the page now)
      return;
    case MESSAGE.HIGHLIGHT:
      // Page highlights: the switcher goes to one; a page's hook or highlighter asks about its own top frame's page only.
      if (typeof message.action !== 'string') return;
      if (fromSwitcher(sender)) {
        if (message.action !== 'open' || typeof message.url !== 'string') return;
        openHighlight(message.url, message.id).then(respond, () => respond({ ok: false }));
        return true;
      }
      if (!fromContentScript(sender) || sender.frameId !== 0 || sender.tab.incognito || !canHighlight(sender.tab)) return;
      highlightFromPage(sender.tab, message).then(respond, () => respond({}));
      return true;
    case MESSAGE.STICKY_NOTES:
      // Sticky notes: the switcher goes to one; a page's notes ask about its own top frame's page only.
      if (typeof message.action !== 'string') return;
      if (fromSwitcher(sender)) {
        if (message.action !== 'open' || typeof message.url !== 'string') return;
        openStickyNote(message.url, message.id).then(respond, () => respond({ ok: false }));
        return true;
      }
      if (!fromContentScript(sender) || sender.frameId !== 0 || !canStick(sender.tab)) return;
      stickyFromPage(sender.tab, message).then(respond, (error) => respond(failedAnswer(error)));
      return true;
    case MESSAGE.DRAW:
      // Drawings: the switcher shows a page that has some; a page's draw.js asks about its own top frame's page only.
      if (typeof message.action !== 'string') return;
      if (fromSwitcher(sender)) {
        if (message.action !== 'open' || typeof message.url !== 'string') return;
        openDrawing(message.url).then(respond, () => respond({ ok: false }));
        return true;
      }
      if (!fromContentScript(sender) || sender.frameId !== 0 || !canDraw(sender.tab)) return;
      drawFromPage(sender.tab, message).then(respond, (error) => respond(failedAnswer(error)));
      return true;
    case MESSAGE.FORM_FILLER:
      // The Form filler's saved sets: a page's form-filler.js asks about its own top frame's page only.
      if (typeof message.action !== 'string' || !fromContentScript(sender) || sender.frameId !== 0 || !canFillForms(sender.tab)) return;
      formFillerFromPage(sender.tab, message).then(respond, () => respond({}));
      return true;
    case MESSAGE.SITE_CODE:
      // Site CSS & JS: the manager page, the switcher (opening the manager), or a page's site-code.js about its own top frame's page.
      if (typeof message.action !== 'string') return;
      if (isOwnUrl(sender.url, SITE_CODE_PAGE)) { siteCodeFromManager(message).then(respond, () => respond(null)); return true; }
      if (fromSwitcher(sender) && message.action === 'manager') {
        (Number.isInteger(message.tabId) ? chrome.tabs.get(message.tabId).catch(() => null) : Promise.resolve(null))
          .then((tab) => openSiteCodeManager(tab)).then((tab) => respond({ ok: !!tab }), () => respond({ ok: false }));
        return true;
      }
      if (!fromContentScript(sender) || sender.frameId !== 0 || !canHaveSiteCode(sender.tab)) return;
      siteCodeFromPage(sender.tab, message).then(respond, () => respond({}));
      return true;
    case MESSAGE.REQUEST_RULES:
      // Request rules: the manager page, the switcher and the network inspector (requestRulesMessage).
      if (typeof message.action !== 'string') return;
      requestRulesMessage(message, sender).then(respond, () => respond(null));
      return true;
    case MESSAGE.JSON_VIEWER:
      // The JSON viewer: hotkey.js found a JSON document in its top frame, or json-viewer.js asks for its texts.
      if (typeof message.action !== 'string' || !fromContentScript(sender) || sender.frameId !== 0 || !canViewJson(sender.tab)) return;
      jsonViewerFromPage(sender.tab, message).then(respond, () => respond(null));
      return true;
    case MESSAGE.WATCH:
      // The switcher's watched pages: read a page's part, look at watches now, pick a part in a page.
      if (!fromSwitcher(sender) || typeof message.action !== 'string') return;
      watchFromSwitcher(message).then(respond, () => respond({ ok: false }));
      return true;
    case MESSAGE.WATCH_PICKED:
      // The element picker in a page (utils/watch-picker.js): only about the page's own tab, which it was put in for.
      if (fromContentScript(sender) && sender.frameId === 0 && !sender.tab.incognito) watchPicked(sender.tab, message).catch(() => {});
      return;
    case MESSAGE.GALLERY:
      // The media downloader's Download gallery…: crawls and patterns (utils/gallery-crawl.js), the Next button picked in its
      // page; the download manager page shows the crawls and stops them.
      if (typeof message.action !== 'string') return;
      if (!fromSwitcher(sender) && !(isOwnUrl(sender.url, DOWNLOAD_PAGE) && ['list', 'cancel', 'remove'].includes(message.action))) return;
      galleryFromSwitcher(message).then(respond, () => respond({ ok: false }));
      return true;
    case MESSAGE.GALLERY_PICKED:
      // The picker put in a page for Download gallery…'s Next button: only about the page's own tab.
      if (fromContentScript(sender) && sender.frameId === 0 && !sender.tab.incognito) galleryPicked(sender.tab, message).catch(() => {});
      return;
    case MESSAGE.AUTO_RULES:
      // Automatic download rules (utils/auto-rules-runner.js): a page's watcher (auto-rules-watch.js), else the switcher's
      // media downloader and the download manager page.
      if (typeof message.action !== 'string') return;
      if (fromSwitcher(sender) || isOwnUrl(sender.url, DOWNLOAD_PAGE)) {
        autoRulesAction(message).then(respond, () => respond({ ok: false }));
        return true;
      }
      if (!fromContentScript(sender) || sender.frameId !== 0) return;
      autoRulesFromPage(sender.tab, message).then(respond, () => respond(null));
      return true;
    case MESSAGE.SNIPPET:
      return snippetMessage(message, sender, respond);
    case MESSAGE.UPDATE:
      // The updater (Settings → Version, the notice, the progress): utils/update-check.js.
      if (!fromSwitcher(sender) || typeof message.action !== 'string') return;
      Promise.resolve(currentPreferences())
        .then((preferences) => updateAction(message, { openWindow: openUpdateWindow, preferences }))
        .then((answer) => { if (['check', 'first-open', 'skip', 'snooze'].includes(message.action)) refreshUpdateWaiting(); respond(answer); }, () => respond({ ok: false, error: 'failed' }));
      return true;
  }
});

// ---------------------------------------------------------------- watched pages (utils/page-watch.js, utils/watch-checks.js)
// Looked at when due (one alarm, for the next one), and at once when the switcher asks. What changed is said by the toolbar
// button's badge (how many changes are unseen, in amber), a note on the page on screen and, when the watch asks and the
// notifications permission was given (the watch's form asks for it), a system notification, which opens the page.
const WATCH_NOTIFICATION = 'tabazing-watch:';
const PICK_MILLISECONDS = 30 * 60000; // a picker left open longer is forgotten
const PICK_DELAY_MILLISECONDS = 400; // the switcher closes first
let watchScheduleTimer = 0, watchRun = null, notificationsHeard = false;
function scheduleWatchesSoon(delay = 500) {
  clearTimeout(watchScheduleTimer);
  watchScheduleTimer = setTimeout(() => scheduleWatches().catch(() => {}), delay);
}
// How many changes are unseen: the badge, its colour and the tooltip follow.
function noteWatchUnseen(list) {
  const count = unseenCount(list);
  if (count === watchUnseen) return;
  watchUnseen = count;
  updateBadge();
  updateBadgeColor();
  updateActionTitle();
}
getWatches().then(noteWatchUnseen).catch(() => {});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes[KEY.WATCHES]) return;
  const list = Array.isArray(changes[KEY.WATCHES].newValue) ? changes[KEY.WATCHES].newValue : [];
  noteWatchUnseen(list);
  scheduleWatchesSoon();
  // A change seen (in the switcher): its notification goes.
  if (chrome.notifications) {
    const before = new Map((Array.isArray(changes[KEY.WATCHES].oldValue) ? changes[KEY.WATCHES].oldValue : []).map((watch) => [watch.id, watch.unseen]));
    for (const id of before.keys()) {
      const now = list.find((watch) => watch.id === id);
      if (before.get(id) > 0 && !(now && now.unseen > 0)) Promise.resolve(chrome.notifications.clear(WATCH_NOTIFICATION + id)).catch(() => {});
    }
  }
});
function runDueWatches() {
  watchRun ||= checkDueWatches().then(watchesLooked).catch(() => {}).finally(() => { watchRun = null; scheduleWatchesSoon(0); });
  return watchRun;
}
chrome.alarms.onAlarm.addListener((alarm) => { if (alarm.name === WATCH_ALARM) runDueWatches(); });
chrome.runtime.onStartup.addListener(() => scheduleWatchesSoon(0));
chrome.runtime.onInstalled.addListener(() => scheduleWatchesSoon(0));

// What the looks found: each change a watch alerts on is said.
async function watchesLooked(looked) {
  for (const { watch, result } of looked) if (result && result.alert) await alertWatch(watch, result).catch(() => {});
  return looked;
}
const formatNumber = (number) => { try { return new Intl.NumberFormat(uiLang()).format(number); } catch { return String(number); } };
async function alertWatch(watch, result) {
  await loadLang();
  const name = watchName(watch);
  const [shown] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }).catch(() => []);
  if (shown && !shown.incognito && INJECTABLE.test(shown.url || '')) pageToast(shown.id, translate('watchToast', { name }));
  if (!watch.notify || !chrome.notifications || !(await chrome.permissions.contains({ permissions: ['notifications'] }).catch(() => false))) return;
  const numbers = result.number !== null && result.previousNumber !== null && result.number !== result.previousNumber;
  const message = numbers ? translate('watchNotificationNumber', { before: formatNumber(result.previousNumber), after: formatNumber(result.number) })
    : changeSummary(result.diff) || translate('watchNotificationChanged');
  let host = '';
  try { host = new URL(watch.url).host; } catch {}
  await Promise.resolve(chrome.notifications.create(WATCH_NOTIFICATION + watch.id, {
    type: 'basic', iconUrl: chrome.runtime.getURL('icons/icon128.png'), title: translate('watchNotificationTitle', { name }), message, contextMessage: host, priority: 1,
  })).catch(() => {});
}
// A notification clicked: its page shown (the open tab, else a new one), its changes seen.
async function watchNotificationClicked(notificationId) {
  if (typeof notificationId !== 'string' || !notificationId.startsWith(WATCH_NOTIFICATION)) return;
  const id = notificationId.slice(WATCH_NOTIFICATION.length);
  Promise.resolve(chrome.notifications.clear(notificationId)).catch(() => {});
  const watch = (await getWatches()).find((x) => x.id === id);
  if (!watch) return;
  await showWatchedPage(watch.url);
  await markWatchesSeen([id]);
}
async function showWatchedPage(url) {
  const tabs = await chrome.tabs.query({}).catch(() => []);
  const open = tabs.find((tab) => !tab.incognito && samePageWatched(tab.url, url));
  const tab = open ? await chrome.tabs.update(open.id, { active: true }) : await chrome.tabs.create({ url, active: true });
  if (tab) await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
  return tab;
}
// (The notifications API is there only once its permission is: listened to from then on.)
function listenToNotifications() {
  if (notificationsHeard || !chrome.notifications || !chrome.notifications.onClicked) return;
  notificationsHeard = true;
  chrome.notifications.onClicked.addListener((id) => { watchNotificationClicked(id).catch(() => {}); downloadNotificationClicked(id).catch(() => {}); });
}
listenToNotifications();
chrome.permissions.onAdded.addListener((permissions) => { if (permissions.permissions && permissions.permissions.includes('notifications')) listenToNotifications(); });

// A watch to add (or one being changed), as the switcher's form opens with it: only what the form has, checked.
function cleanDraft(draft) {
  const out = {};
  for (const key of ['id', 'name', 'url', 'title', 'favIconUrl', 'selector', 'label']) if (typeof draft[key] === 'string') out[key] = draft[key].slice(0, 2000);
  if (typeof draft.text === 'string') out.text = normalizeText(draft.text);
  for (const key of ['ignoreCase', 'ignoreWhitespace', 'ignoreNumbers', 'notify', 'reopen']) if (typeof draft[key] === 'boolean') out[key] = draft[key];
  for (const key of ['minimumChange', 'interval']) if (Number.isFinite(draft[key])) out[key] = draft[key];
  if (draft.condition && typeof draft.condition === 'object') {
    out.condition = { kind: String(draft.condition.kind || 'any').slice(0, 20), text: String(draft.condition.text || '').slice(0, 500), value: Number(draft.condition.value) || 0 };
  }
  return out;
}
// The switcher over `tab`, showing the watch form with `draft` (launch show 'watch:draft').
async function openWatchDraft(tab, draft) {
  await chrome.storage.session.set({ [KEY.WATCH_DRAFT]: cleanDraft(draft) });
  trigger(0, tab, 'icon', false, false, '', 'watch:draft');
}
// The page's menu: "Watch this page for changes…": the form, with the whole page as it shows now.
async function watchFromPage(tab, shown) {
  if (!INJECTABLE.test(tab.url || '')) return null;
  const read = await readTab(tab, '');
  await openWatchDraft(shown.id === tab.id ? tab : shown, { url: tab.url, title: tab.title || '', favIconUrl: tab.favIconUrl || '', selector: '', label: '', ...(read && read.ok ? { text: read.text } : {}) });
  return null;
}
// The element picker in `tab`, for the watch `draft` (what the form had: it opens again with the part picked, or as it
// was if the picker is cancelled and `draft.reopen`). Resolves to whether it could be shown.
async function pickInPage(tab, draft = {}) {
  if (!tab || tab.incognito || !INJECTABLE.test(tab.url || '')) return false;
  await loadLang();
  const now = Date.now();
  const picking = (await chrome.storage.session.get(KEY.WATCH_PICKING).catch(() => ({})))[KEY.WATCH_PICKING] || {};
  for (const id of Object.keys(picking)) if (!(now - picking[id].t < PICK_MILLISECONDS)) delete picking[id];
  picking[tab.id] = { draft: cleanDraft({ ...draft, url: tab.url, title: draft.title || tab.title || '', favIconUrl: tab.favIconUrl || draft.favIconUrl || '' }), t: now };
  await chrome.storage.session.set({ [KEY.WATCH_PICKING]: picking });
  await chrome.tabs.update(tab.id, { active: true }).catch(() => {});
  await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
  const texts = {
    title: translate('watchPickerTitle'), hint: translate('watchPickerHint', { up: '{up}', down: '{down}', escape: '{escape}' }),
    watch: translate('watchPickerWatch'), again: translate('watchPickerAgain'), cancel: translate('cancel'), empty: translate('watchPickerEmpty'), ...pageDirection(),
  };
  const [injection] = await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [0] }, func: watchPicker, args: [texts, MESSAGE.WATCH_PICKED] }).catch(() => []);
  return !!injection;
}
// The picker said what was picked (or that it was given up): the form again, with that part and what it says now.
async function watchPicked(tab, message) {
  const stored = (await chrome.storage.session.get(KEY.WATCH_PICKING).catch(() => ({})))[KEY.WATCH_PICKING] || {};
  const picking = stored[tab.id];
  if (!picking || !(Date.now() - picking.t < PICK_MILLISECONDS)) return;
  delete stored[tab.id];
  await chrome.storage.session.set({ [KEY.WATCH_PICKING]: stored });
  if (message.cancel === true) { if (picking.draft.reopen) await openWatchDraft(tab, picking.draft); return; }
  if (typeof message.selector !== 'string' || !message.selector || message.selector.length > 2000) return;
  const read = await readTab(tab, message.selector);
  await openWatchDraft(tab, {
    ...picking.draft, url: tab.url, title: picking.draft.title || tab.title || '', selector: message.selector,
    label: typeof message.label === 'string' ? message.label.replace(/\s+/g, ' ').trim().slice(0, 200) : '', ...(read && read.ok ? { text: read.text } : {}),
  });
}
// The tab to pick a part of `url` in: the one given (`tabId`), else one showing it, else a new one; loaded (not asleep).
async function pageForPicking(tabId, url) {
  let tab = Number.isInteger(tabId) ? await chrome.tabs.get(tabId).catch(() => null) : null;
  if (!tab && typeof url === 'string') tab = (await chrome.tabs.query({}).catch(() => [])).find((x) => !x.incognito && samePageWatched(x.url, url)) || null;
  if (!tab && typeof url === 'string' && INJECTABLE.test(url)) tab = await chrome.tabs.create({ url, active: true }).catch(() => null);
  if (!tab) return null;
  if (tab.discarded) await chrome.tabs.reload(tab.id).catch(() => {});
  if (tab.discarded || tab.status !== 'complete') await tabLoaded(tab.id);
  return chrome.tabs.get(tab.id).catch(() => null);
}
function tabLoaded(tabId, timeout = 20000) {
  return new Promise((resolve) => {
    const done = () => { clearTimeout(timer); chrome.tabs.onUpdated.removeListener(listen); resolve(); };
    const listen = (id, changes) => { if (id === tabId && changes.status === 'complete') done(); };
    const timer = setTimeout(done, timeout);
    chrome.tabs.onUpdated.addListener(listen);
  });
}
// What the switcher asks of the watched pages (MESSAGE.WATCH).
async function watchFromSwitcher(message) {
  switch (message.action) {
    case 'read': // (the form's preview: what the part says now)
      if (typeof message.url !== 'string' || !INJECTABLE.test(message.url)) return { ok: false, error: 'url' };
      return readWatched(message.url, typeof message.selector === 'string' ? message.selector.slice(0, 2000) : '');
    case 'check': {
      if (typeof message.id !== 'string') return { ok: false };
      const looked = await watchesLooked(await checkWatches([message.id]));
      return looked.length ? { ok: true, watch: looked[0].watch } : { ok: false };
    }
    case 'check-all': {
      const ids = (await getWatches()).filter((watch) => !watch.paused).map((watch) => watch.id);
      const looked = await watchesLooked(await checkWatches(ids));
      return { ok: true, count: looked.length };
    }
    case 'pick': {
      const url = typeof message.url === 'string' && INJECTABLE.test(message.url) ? message.url : null;
      if (!Number.isInteger(message.tabId) && !url) return { ok: false };
      const draft = message.draft && typeof message.draft === 'object' ? message.draft : {};
      setTimeout(() => pageForPicking(message.tabId, url).then((tab) => (tab ? pickInPage(tab, { reopen: true, ...draft }) : false)).catch(() => {}), PICK_DELAY_MILLISECONDS);
      return { ok: true };
    }
    default: return { ok: false };
  }
}

// ---------------------------------------------------------------- Download gallery… (utils/gallery.js, utils/gallery-crawl.js)
// Crawls run here (the switcher may close meanwhile); one that ends says so on its page with a Review button, which opens the
// switcher's review. The Next button can be picked in the page (the watched pages' picker): the switcher opens again with it.
const GALLERY_TOAST = 'gallery:';
onGalleryFinished((job) => { galleryNote(job).catch(() => {}); });
async function galleryNote(job) {
  await loadLang();
  const tab = await noteTab(job.tabId, job.incognito);
  if (!tab) return;
  const id = GALLERY_TOAST + job.id;
  toastedDownloads.add(id);
  const count = (job.items || []).length;
  const text = job.mode === 'pattern' ? translate('galleryToastPattern', { count }) : translate('galleryToastPages', { count, pages: job.pages || 0 });
  await showDownloadNotes(tab, [{ key: id, kind: 'finished', tone: count ? 'success' : 'info', text, actions: count ? [{ action: 'gallery-review', label: translate('galleryToastReview'), ids: [id] }] : [] }]);
}
async function galleryFromSwitcher(message) {
  const tab = Number.isInteger(message.tabId) ? await chrome.tabs.get(message.tabId).catch(() => null) : null;
  if (message.action === 'pick') {
    if (!tab || tab.incognito || !INJECTABLE.test(tab.url || '')) return { ok: false };
    const draft = message.draft && typeof message.draft === 'object' ? JSON.parse(JSON.stringify(message.draft)) : {};
    await chrome.storage.session.set({ [KEY.GALLERY_DRAFT]: { draft, tabId: tab.id, picking: true, t: Date.now() } });
    setTimeout(() => pageForPicking(tab.id).then((page) => (page ? pickGalleryNext(page) : false)).catch(() => {}), PICK_DELAY_MILLISECONDS);
    return { ok: true };
  }
  return galleryAction(message, tab);
}
async function pickGalleryNext(tab) {
  await loadLang();
  await chrome.tabs.update(tab.id, { active: true }).catch(() => {});
  await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
  const texts = {
    title: translate('galleryPickerTitle'), hint: translate('watchPickerHint', { up: '{up}', down: '{down}', escape: '{escape}' }),
    watch: translate('galleryPickerUse'), again: translate('watchPickerAgain'), cancel: translate('cancel'), empty: translate('watchPickerEmpty'), ...pageDirection(),
  };
  const [injection] = await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [0] }, func: watchPicker, args: [texts, MESSAGE.GALLERY_PICKED] }).catch(() => []);
  return !!injection;
}
// The Next button picked (or the picker given up): the switcher's gallery form again, with its selector.
async function galleryPicked(tab, message) {
  const stored = (await chrome.storage.session.get(KEY.GALLERY_DRAFT).catch(() => ({})))[KEY.GALLERY_DRAFT];
  if (!stored || !stored.picking || stored.tabId !== tab.id || !(Date.now() - stored.t < PICK_MILLISECONDS)) return;
  const draft = { ...stored.draft };
  if (message.cancel !== true && typeof message.selector === 'string' && message.selector && message.selector.length <= 2000) draft.selector = message.selector;
  await chrome.storage.session.set({ [KEY.GALLERY_DRAFT]: { draft, tabId: tab.id, t: Date.now() } });
  trigger(0, tab, 'icon', false, false, '', 'downloads:gallery');
}

// ---------------------------------------------------------------- automatic download rules (utils/auto-rules-runner.js)
// Their watcher follows the rules (registered for their sites); what they download is said on the page, a rule's files
// together ("Auto rule ‘X’ downloaded 5 images"), and so is a rule paused for firing too often.
watchAutoRules({
  downloaded: ({ tab, rule, count, images }) => autoRuleNote(tab, () => (images ? translate('autoRuleToastImages', { name: rule.name, count }) : translate('autoRuleToastFiles', { name: rule.name, count })), 'success').catch(() => {}),
  paused: ({ tab, rule }) => autoRuleNote(tab, () => translate('autoRulePausedToast', { name: rule.name }), 'error').catch(() => {}),
});
async function autoRuleNote(tab, text, tone) {
  await loadLang();
  const shown = await noteTab(tab.id, tab.incognito);
  if (!shown) return;
  await showDownloadNotes(shown, [{ key: `auto:${Date.now()}`, kind: tone === 'error' ? 'failed' : 'finished', tone, text: text(), actions: [{ action: 'manager', label: translate('downloadToastManager'), ids: [] }] }]);
}
chrome.storage.onChanged.addListener((changes, area) => { if (area === 'local' && changes[KEY.AUTO_RULES]) autoRulesChanged(); });
chrome.runtime.onStartup.addListener(() => { syncAutoRules().catch(() => {}); });
chrome.runtime.onInstalled.addListener(() => { syncAutoRules({ inject: true }).catch(() => {}); });
chrome.tabs.onRemoved.addListener((tabId) => autoRulesTabRemoved(tabId));
syncAutoRules().catch(() => {});

scheduleWatchesSoon();
// How long this worker took to start: from its start to here, every module read and run (tests/e2e/performance.e2e.js).
performance.mark('tabazing:background');

// For the unit tests (tests/): everything above, by name. Nothing in the extension imports this file.
export {
  SWITCHER_URL, EXTENSION_REAL_ORIGIN, INJECTABLE, badgeTimer, updateBadge, quietAt, steps, watchCycling,
  settleTimer, onCyclingRun, injectNudge, checkShortcut, setup, opening, watchdog, overlayOpen, lastTrigger,
  trigger, openSwitcher, storeLaunch, tellSwitcher, switcherMayBeOpen, lastLaunch, stateOf, openedStates, openedIn, preferencesKnown, readPreferences, mruKnown,
  grabs, currentGrab, startGrab, keepGrab, grabOnAlt, injectInto, dropOverlay, ownPage, standbyTimers, prepareSwitcher, prepareActiveTabs, wakeSnoozed, wakeOne, lastNormalWindow,
  WATCH_FIRST_MILLISECONDS, altLetGo, tellAltLetGo, callBridged, askBridged, bridgePorts, armWatchdog, disarmWatchdog, openPopupWindow, overlayHost, removeOverlay, restoreWindow,
  flyoutOver, offerFlyout, injectFlyout, injectPageScripts, mediaResync, resyncMedia, checkMedia, pageMediaState, CHECK_MILLISECONDS, captureOne, reopenOver, fromContentScript, fromSwitcher,
  pageTexts, readPageTexts, keepPageText, forgetPageText, forgetPageTexts,
  loadedAt, createdAt, firstPageSeen, samePage, awayClock, noteChanged, syncTidyAlarm, tidyTabs, switchToOpenCopy, pageToast, referenceIn, relatedTabs, markdownLink, pageKeyAction, goToLastTab, goToWorkspace,
  currentPreferences, updateActionTitle, pageToastSoon, TOAST_TRIES, TOAST_RETRY_MILLISECONDS, goToPreviousWorkspace, switchFromPage, addPageToWorkspace, workspaceFromSwitcher,
  noteUnseen,
  menus, MENUS_MILLISECONDS, menuData, menuTab, menuTexts, updateMenus, menusSoon, menuClicked, setWorkspaceTab, starPage, newWorkspaceWithPage, snoozeFromPage, archiveFromPage, closeTab, toastInWindow,
  copyFromPage, copyInPage, addLinkToWorkspace, openLinkInWorkspace, addTabToWorkspace, addedText, mediaFromPage, mediaElement, isWebLink,
  PAGE_TOOLS_DELAY_MILLISECONDS, pageToolTexts, startPageTools, runPageTools, captureTab, pageTool, scanForCodes, editPicture, readPageBlob, pageToolsMessage, screenshotName, saveScreenshot,
  goToWorkspaceInOrder, updateBadgeColor, BADGE_COLORS, BADGE_OWN_COLORS, BADGE_DOWNLOAD_COLORS, downloadsOnBadge, downloadFinished, previewFromMenu,
  runningDownloads, rememberDownloadTab, readDownloadTabs, downloadCreated, browserDownloadEvent, downloadEnded, downloadNotification, downloadNotificationClicked, DOWNLOAD_NOTIFICATION,
  downloadEvent, sayDownloadEvents, noteTab, downloadNote, showDownloadNotes, downloadNoteAction, toastedDownloads,
  forgetMenuData,
  pagesWithHighlights, paintedTabs, highlightFocus, canHighlight, tellHighlighter, injectHighlighter, highlightInPage, paintHighlights, highlighterTexts, highlightState, highlightFromPage, openHighlight,
  pagesWithStickyNotes, stuckTabs, stickyFocus, canStick, tellStickyNotes, injectStickyNotes, paintStickyNotes, stickyNotesInPage, openStickyNote, stickyNoteTexts, stickyFromPage,
  pagesWithDrawings, drawTabs, canDraw, tellDraw, injectDraw, paintDrawings, drawInPage, openDrawing, drawTexts, drawFromPage, drawPicture, failedAnswer,
  canCheckAccessibility, ACCESSIBILITY_FILES, toggleAccessibility, accessibilityInPage, accessibilityTexts,
  canFillForms, formFillerCommand, runFormFiller, formFillerInPage, formFillerSetup, formFillerFromPage,
  canHaveSiteCode, runSiteCode, siteCodeInPage, siteCodeState, siteCodeSetup, siteCodeFromPage, openSiteCodeManager, editSiteCodeRule, siteCodeFromManager,
  syncRequestRulesSoon, listenToDebugger, openRequestRules, requestRulesMessage,
  canViewJson, showJsonViewer, pluralForms, jsonViewerTexts, jsonViewerFromPage,
  pictureInPictureProblem, sayPictureInPicture, pictureInPictureFromMenu, pictureInPictureShortcut, pictureInPictureFrame, closePictureInPictureOnReturn,
  LIMIT_URL, usageInTurn, usageSoon, readUsageState, readFocus, usageTarget, changeDays, syncUsage, limitNow, blockOf, blockTabs, releaseTabs, watchLimit, guardTab,
  startFocus, endFocus, scheduleFocus, advanceFocus, usageAction, usageMessage, usageTick, usageStarted, syncUsageAlarm, FOCUS_BADGE_COLORS,
  networkFromPage,
  watchUnseen, BADGE_WATCH_COLORS, WATCH_NOTIFICATION, scheduleWatchesSoon, noteWatchUnseen, runDueWatches, watchesLooked, alertWatch, watchNotificationClicked, showWatchedPage,
  listenToNotifications, cleanDraft, openWatchDraft, watchFromPage, pickInPage, watchPicked, pageForPicking, tabLoaded, watchFromSwitcher, GALLERY_TOAST, galleryNote, galleryFromSwitcher, pickGalleryNext, galleryPicked, autoRuleNote, menuSnippets, snippetLook, snippetJob, callSnippetInsert, snippetInsertInPage, runSnippet, insertSnippet, expandInPage, showSnippetPicker, claimSnippetFrame, claimSnippetField, snippetPickerFromKey, snippetFromMenu, snippetPickerFromMenu, saveSnippetFromPage, selectedPageText, snippetFromPalette, snippetSwitcherClosed, snippetMessage, SNIPPET_REPEAT_MILLISECONDS, SNIPPET_PENDING_MILLISECONDS, SNIPPET_AFTER_CLOSE_MILLISECONDS,
  refreshUpdateWaiting, openUpdateWindow,
};
