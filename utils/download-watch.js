// The download manager's side of the background (background.js wires it in): what the toolbar icon shows while downloads run
// (their count on the badge, a progress ring round the icon), what happens as one finishes (a chime, the file opened in a
// tab), the rules and Settings' folders that choose where a download is saved (downloads.onDeterminingFilename: Chrome only), finished downloads
// leaving the list after a while (the files stay), hiding Chrome's own downloads bubble, and the download page's retry and
// download-again. Settings -> Downloads says which (utils/download-manager.js: downloadPreferences).
import { KEY, MESSAGE, DOWNLOADS_ALARM } from './constants.js';
import { IS_FIREFOX } from './browser.js';
import { stateOf, ACTIVE_STATES, cleanRules, placeDownload, drawProgressRing, fileUrlOf, opensInBrowser, typeOf, fileNameOf } from './download-manager.js';
import { playChime } from './chime.js';
import { withOffscreen } from './offscreen.js';
import { useReferer } from './media-downloads.js';
import { askedName } from './download-names.js';

const POLL_MILLISECONDS = 1000; // (the browser says nothing as bytes come in: the running ones are read again this often)
const FORGET_EVERY_MINUTES = 360;
const ICON_SIZES = [16, 32];
const RING_COLOR = '#1a73e8';
const RETRYABLE = /^(https?|ftp|data):/i;

let hooks = { preferences: async () => ({}), badgeChanged() {}, finished() {} };
let active = []; // the downloads in progress (running, paused or held back), as last read
let pollTimer = 0, refreshing = null, ringShown = '', iconBitmaps = null;
let rules = null; // the rules (KEY.DOWNLOAD_RULES), once read
let folderMode = null; // Settings -> Downloads -> Folders, as last read (null: not yet)
const routedUrls = new Set(); // this extension's own downloads that the rules may still route (retried ones)

/** How many downloads are in progress and how far they are together (fraction -1: no size known), as last read. */
export function activeDownloads() {
  let received = 0, total = 0;
  for (const item of active) if (item.totalBytes > 0) { received += item.bytesReceived || 0; total += item.totalBytes; }
  return { count: active.length, fraction: total ? Math.min(1, received / total) : -1 };
}

// ------------------------------------------------------------------------------------------------- the toolbar icon
async function iconImages() {
  if (iconBitmaps) return iconBitmaps;
  const blob = await (await fetch(chrome.runtime.getURL('icons/icon32.png'))).blob();
  iconBitmaps = await createImageBitmap(blob);
  return iconBitmaps;
}
// The ring round the icon while downloads run (Settings -> Downloads: "Progress ring on the toolbar icon"), set only as it
// changes (by a hundredth); the icon as it was once none run.
async function updateRing(preferences) {
  const { count, fraction } = activeDownloads();
  const wanted = count && preferences.downloadRing !== false && typeof OffscreenCanvas === 'function' ? String(fraction < 0 ? -1 : Math.round(fraction * 100)) : '';
  if (wanted === ringShown) return;
  try {
    if (!wanted) await chrome.action.setIcon({ path: { 16: 'icons/icon16.png', 32: 'icons/icon32.png' } });
    else {
      const icon = await iconImages();
      const imageData = {};
      for (const size of ICON_SIZES) {
        const context = new OffscreenCanvas(size, size).getContext('2d');
        drawProgressRing(context, size, fraction, { icon, color: RING_COLOR });
        imageData[size] = context.getImageData(0, 0, size, size);
      }
      await chrome.action.setIcon({ imageData });
    }
    ringShown = wanted;
  } catch {}
}

// ------------------------------------------------------------------------------------------ the downloads in progress
/** Reads the downloads in progress again: the badge and the ring follow, and they are read again while any runs. */
function refreshDownloads() {
  refreshing ||= (async () => {
    try {
      const before = active.length;
      active = (await chrome.downloads.search({ state: 'in_progress' })).filter((item) => ACTIVE_STATES.includes(stateOf(item)));
      if (active.length !== before) hooks.badgeChanged();
      const preferences = await hooks.preferences();
      await updateRing(preferences);
      clearTimeout(pollTimer);
      if (active.some((item) => !item.paused) && preferences.downloadRing !== false) pollTimer = setTimeout(refreshDownloads, POLL_MILLISECONDS);
    } catch {} finally { refreshing = null; }
  })();
  return refreshing;
}

// A finished download: the chime, the file opened in a tab, and what background.js says (a note on the page).
export async function chime() {
  if (IS_FIREFOX || !chrome.offscreen) { await playChime().catch(() => {}); return; } // (Firefox's background is a page: it can)
  await withOffscreen(() => chrome.runtime.sendMessage({ type: MESSAGE.OFFSCREEN_CHIME })).catch(() => {});
}
async function autoOpen(item, preferences) {
  if (IS_FIREFOX || item.incognito || !preferences.downloadAutoOpen || !preferences.downloadAutoOpen.includes(typeOf(item)) || !opensInBrowser(fileNameOf(item.filename))) return;
  if (!(await chrome.extension.isAllowedFileSchemeAccess())) return; // (Chrome lets it open files only with "Allow access to file URLs")
  await chrome.tabs.create({ url: fileUrlOf(item.filename), active: false });
}
/** downloads.onChanged: one started, ended, paused or went on. */
export async function downloadWatchChanged(delta) {
  if (!delta || (!delta.state && !delta.paused && !delta.danger && !delta.exists)) return;
  await refreshDownloads();
  const ended = delta.state && delta.state.current;
  if (ended !== 'complete' && ended !== 'interrupted') return;
  const [item] = await chrome.downloads.search({ id: delta.id }).catch(() => []);
  if (!item) return;
  const state = stateOf(item);
  if (state === 'cancelled') return;
  const preferences = await hooks.preferences();
  if (preferences.downloadSound) chime();
  if (state === 'done') await autoOpen(item, preferences).catch(() => {});
  await hooks.finished(item, state === 'done');
}

// ------------------------------------------------------------------------------------------------------------ rules
async function readRules() {
  const stored = await chrome.storage.local.get(KEY.DOWNLOAD_RULES).catch(() => ({}));
  rules = cleanRules(stored[KEY.DOWNLOAD_RULES]);
  return rules;
}
// downloads.onDeterminingFilename (Chrome): the first rule that takes the download saves it in its folder under its name.
// The browser waits for an answer for every download: one is always given (none: as the browser chose). Not this
// extension's own, unless retried here: those get back the name they asked for (utils/download-names.js).
function determineFilename(item, suggest) {
  const mode = () => (folderMode !== null ? Promise.resolve(folderMode) : hooks.preferences().then((preferences) => (folderMode = preferences.downloadFolders || 'off'), () => 'off'));
  if (item.byExtensionId === chrome.runtime.id && !routedUrls.delete(item.url)) {
    Promise.all([askedName(item.url), mode()]).then(([asked, currentMode]) => {
      // (a name without a folder goes into Settings' folder for it; one with a folder of its own keeps it)
      const placed = (!asked || !/[\\/]/.test(asked.filename)) && /^(https?|ftp):/i.test(item.url || '') ? placeDownload([], currentMode, asked ? { ...item, filename: asked.filename } : item) : null;
      try {
        if (placed) suggest({ filename: placed.filename, conflictAction: asked ? asked.conflictAction : placed.conflictAction });
        else if (asked) suggest({ filename: asked.filename, conflictAction: asked.conflictAction }); else suggest();
      } catch {}
    });
    return true;
  }
  const answer = (list, currentMode) => {
    const route = placeDownload(list, currentMode, item);
    try { if (route) suggest({ filename: route.filename, conflictAction: route.conflictAction }); else suggest(); } catch {}
  };
  if (rules && folderMode !== null) { answer(rules, folderMode); return undefined; }
  Promise.all([rules || readRules(), mode()]).then(([list, currentMode]) => answer(list, currentMode), () => answer([], 'off'));
  return true;
}

// --------------------------------------------------------------------------------------- the settings that need it
/** Finished (and failed) downloads leave the list after the days chosen (0: never). The files stay. */
async function syncForgetAlarm(preferences) {
  const days = preferences.downloadForgetDays || 0;
  const alarm = await chrome.alarms.get(DOWNLOADS_ALARM).catch(() => null);
  if (days && !alarm) chrome.alarms.create(DOWNLOADS_ALARM, { delayInMinutes: 1, periodInMinutes: FORGET_EVERY_MINUTES });
  if (!days && alarm) chrome.alarms.clear(DOWNLOADS_ALARM);
}
/** The alarm: those that ended more than the days chosen ago leave the list. */
async function forgetOldDownloads() {
  const days = (await hooks.preferences()).downloadForgetDays || 0;
  if (!days) return;
  const endedBefore = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  for (const state of ['complete', 'interrupted']) await chrome.downloads.erase({ state, endedBefore }).catch(() => {});
}
// Chrome's own downloads bubble, hidden while the setting says so (Chrome only: downloads.setUiOptions).
let barHidden = false;
async function syncBrowserBar(preferences) {
  const hide = preferences.downloadHideBrowserBar === true;
  if (!chrome.downloads.setUiOptions || hide === barHidden) return;
  barHidden = hide;
  await chrome.downloads.setUiOptions({ enabled: !hide }).catch(() => {});
}
/** KEY.PREFERENCES changed: what the toolbar icon shows, the alarm, the browser's bubble. */
export async function downloadPreferencesChanged() {
  const preferences = await hooks.preferences();
  folderMode = preferences.downloadFolders || 'off';
  hooks.badgeChanged();
  await refreshDownloads();
  await syncForgetAlarm(preferences);
  await syncBrowserBar(preferences);
}

// ------------------------------------------------------------------------------------------------ retry, download again
// Chrome lets an extension resume a download without a click only until Chrome has tried 5 times itself (it does, at once,
// as soon as the network breaks): past that the call answers but does nothing. So a resume is watched for a moment.
const RESUME_CHECK_MILLISECONDS = 3000;
async function resumeTook(id) {
  for (let waited = 0; ; waited += 250) {
    const [item] = await chrome.downloads.search({ id }).catch(() => []);
    if (!item || item.state !== 'interrupted') return true;
    if (waited >= RESUME_CHECK_MILLISECONDS) return false;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}
/**
 * The download page's MESSAGE.DOWNLOADS: 'retry' (a failed one: resumed where it can be, else, or when the browser won't
 * resume it, downloaded again from its address with the page it came from as Referer, the old one leaving the list) or
 * 'again' (a new copy). { ok, id (the same one: resumed) }.
 */
export async function downloadsAction(message) {
  if (!['retry', 'again'].includes(message.action) || !Number.isInteger(message.id)) return { ok: false };
  const [item] = await chrome.downloads.search({ id: message.id }).catch(() => []);
  if (!item) return { ok: false };
  if (message.action === 'retry' && item.state === 'interrupted' && item.canResume) {
    try {
      await chrome.downloads.resume(item.id);
      if (await resumeTook(item.id)) return { ok: true, id: item.id };
    } catch {}
  }
  const url = item.url;
  if (!RETRYABLE.test(url || '')) return { ok: false };
  if (item.referrer) await useReferer([url], item.referrer).catch(() => {});
  routedUrls.add(url);
  try {
    const id = await chrome.downloads.download({ url, conflictAction: 'uniquify' });
    if (message.action === 'retry') await chrome.downloads.erase({ id: item.id }).catch(() => {});
    return { ok: true, id };
  } catch {
    routedUrls.delete(url);
    return { ok: false };
  }
}

/**
 * Starts it: `preferences()` -> the settings, `badgeChanged()` (how many run changed), `finished(item, ok)` (one finished or
 * failed: background.js says so on the page). The browser's events are listened to here, at once (a worker woken by one
 * must have its listener).
 */
export function watchDownloads(options) {
  hooks = { ...hooks, ...options };
  if (chrome.downloads.onDeterminingFilename) chrome.downloads.onDeterminingFilename.addListener(determineFilename);
  chrome.downloads.onCreated.addListener(() => { refreshDownloads(); });
  chrome.downloads.onErased.addListener(() => { refreshDownloads(); });
  chrome.storage.onChanged.addListener((changes, area) => { if (area === 'local' && changes[KEY.DOWNLOAD_RULES]) rules = cleanRules(changes[KEY.DOWNLOAD_RULES].newValue); });
  chrome.alarms.onAlarm.addListener((alarm) => { if (alarm.name === DOWNLOADS_ALARM) forgetOldDownloads(); });
  readRules();
  refreshDownloads();
  hooks.preferences().then((preferences) => { folderMode = preferences.downloadFolders || 'off'; return Promise.all([syncForgetAlarm(preferences), syncBrowserBar(preferences)]); }).catch(() => {});
}
