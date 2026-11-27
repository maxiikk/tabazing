// Thumbnail capture. Chrome can only screenshot the *visible* tab of a
// window, so we grab one whenever a tab becomes visible or finishes loading.
// Tabs never shown since the browser started have no preview ("inactive").
// Images never leave the device: they go straight into storage.local (on disk,
// keyed by URL, deleted after 7 days) and are never sent anywhere.

import { KEY, LIMITS, PREVIEW_PREFIX } from './constants.js';
import { savePreview, isOverlayTab, noteCapture, getPreferences } from './store.js';
import { isOwnUrl, normalizeUrl } from './extension.js';

let lastCaptureAt = 0;
// How long the browser's last screenshot took, in milliseconds (0: none taken yet). Opening the switcher waits for
// one only while they are quick: on a busy computer it opens at once, and the page's preview is the one already kept.
// Kept for a worker that starts again (storage.session), so its first open knows it too.
let grabMilliseconds = 0;
export const grabAffordable = () => grabMilliseconds <= LIMITS.SHOT_BUDGET_MILLISECONDS;
chrome.storage.session.get(KEY.GRAB).then((stored) => { if (!grabMilliseconds && stored[KEY.GRAB] > 0) grabMilliseconds = stored[KEY.GRAB]; }).catch(() => {});
// Settings -> Lite mode: the switcher shows the pages' icons instead of screenshots, so none are taken.
const isLite = () => getPreferences().then((preferences) => preferences.lite === true, () => false);
const timers = new Map(); // windowId -> timeout id (debounce per window)

export function scheduleCapture(windowId, delay = 350) {
  cancelCapture(windowId);
  timers.set(windowId, setTimeout(() => {
    timers.delete(windowId);
    captureWindow(windowId).catch(() => {});
  }, delay));
}

export function cancelCapture(windowId) {
  clearTimeout(timers.get(windowId));
  timers.delete(windowId);
}

// `force` waits out the rate limit instead of rescheduling (used right
// before opening the switcher so the current tab's preview is fresh).
export async function captureWindow(windowId, { force = false } = {}) {
  if (await isLite()) return; // Lite mode: no screenshots at all
  const wait = lastCaptureAt + LIMITS.CAPTURE_GAP_MILLISECONDS - Date.now();
  if (wait > 0) {
    if (!force) return scheduleCapture(windowId, wait + 10);
    await new Promise((resolve) => setTimeout(resolve, wait + 10));
  }

  let tab, browserWindow;
  try {
    [tab] = await chrome.tabs.query({ active: true, windowId });
    browserWindow = await chrome.windows.get(windowId);
  } catch {
    return; // window closed meanwhile
  }
  if (!tab || !tab.url || isOwnUrl(tab.url)) return noteCapture('skip', 'no page to capture');
  if (browserWindow.type !== 'normal' || browserWindow.state === 'minimized' || browserWindow.incognito) return noteCapture('skip', 'window is minimized or not a normal window');
  if (await isOverlayTab(tab.id)) return noteCapture('skip', 'Windowful tabs was open over this tab');
  return captureTab(windowId, tab);
}

// Screenshot the visible tab of `windowId` (which must be `tab`) and store it.
// Every outcome is noted (storage.session) so the switcher can say why a preview is missing.
export async function captureTab(windowId, tab) {
  const dataUrl = await grabTab(windowId, tab);
  if (dataUrl) await storeShot(tab, dataUrl);
}

// Opening the switcher (or Alt going down, which starts every shortcut): grab the screenshot of `tab` (the one its
// window shows) before anything covers the page. The browser is asked at once: nothing is read or awaited first (the
// caller knows whether Lite mode is on). Null when there is none to take, so nothing to wait for (one of Windowful tabs'
// own pages, or the rate limit says not now); else a promise of { tab, dataUrl }, or of null when the browser refused,
// the tab changed meanwhile, or the window turns out not to be an ordinary one (`windowRead`: the caller's
// chrome.windows.get, under way). Storing it (storeShot) is slower and can follow.
export function grabForOpen(tab, windowRead) {
  if (!tab || !tab.url || isOwnUrl(tab.url) || Date.now() - lastCaptureAt < LIMITS.CAPTURE_GAP_MILLISECONDS) return null;
  const grabbed = grabTab(tab.windowId, tab);
  return Promise.all([grabbed, windowRead]).then(([dataUrl, browserWindow]) => {
    if (!dataUrl || !browserWindow || browserWindow.type !== 'normal' || browserWindow.state === 'minimized' || browserWindow.incognito) return null;
    return { tab, dataUrl };
  });
}

// The screenshot itself: quick. Null (and a note) if Chrome refused or the tab changed meanwhile.
async function grabTab(windowId, tab) {
  const startedAt = lastCaptureAt = Date.now();
  let dataUrl;
  try {
    dataUrl = await chrome.tabs.captureVisibleTab(windowId, { format: 'jpeg', quality: 80 });
    grabMilliseconds = Math.max(1, Date.now() - startedAt);
    chrome.storage.session.set({ [KEY.GRAB]: grabMilliseconds }).catch(() => {});
  } catch (error) {
    // chrome:// pages, the Web Store and the PDF viewer can't be captured; so can nothing at all if
    // Chrome withholds the extension's site access ("On click" in chrome://extensions).
    noteCapture('error', String((error && error.message) || error).slice(0, 200), tab.url);
    return null;
  }
  // The user may have switched tabs or navigated while the capture was in flight.
  const [still] = await chrome.tabs.query({ active: true, windowId });
  if (!still || still.id !== tab.id || normalizeUrl(still.url) !== normalizeUrl(tab.url)) {
    noteCapture('skip', 'the tab changed during the capture', tab.url);
    return null;
  }
  return dataUrl;
}

// Shrink a screenshot into its two stored copies and save them: a small one for the cards (WebP), a sharp one
// for the big preview. The slow part, so opening the switcher doesn't wait for it; and it holds up the worker while
// it runs (nothing else it does can happen meanwhile), so the sharp copy is a JPEG: WebP took ~10 times as long to
// write at that size (a quarter of a second for a 4K screen). A screenshot that is no larger than the sharp copy
// is kept as it is, without drawing or writing it again. It is decoded once and both copies are drawn from that bitmap.
export async function storeShot(tab, dataUrl) {
  const bitmap = await decode(dataUrl);
  const fits = bitmap && Math.max(bitmap.width, bitmap.height) <= LIMITS.SHARP_MAX;
  const [thumbnail, sharp] = bitmap ? await Promise.all([encode(bitmap), fits ? dataUrl : encode(bitmap, LIMITS.SHARP_MAX, 0.82, 'image/jpeg')]) : [null, null];
  if (bitmap) bitmap.close();
  if (!thumbnail) return noteCapture('error', 'could not shrink the screenshot', tab.url);
  try {
    await savePreview(tab.url, { img: thumbnail, t: Date.now(), sharp });
  } catch (error) {
    return noteCapture('error', 'could not save the preview: ' + String((error && error.message) || error).slice(0, 150), tab.url);
  }
  return noteCapture('ok', '', tab.url);
}

// Decodes the data URL by hand rather than with the Fetch API, so the extension's CSP can forbid all
// network access (connect-src 'none'). Null if it isn't an image.
async function decode(dataUrl) {
  try {
    const comma = dataUrl.indexOf(',');
    if (comma < 0) return null;
    const binaryString = atob(dataUrl.slice(comma + 1));
    const bytes = new Uint8Array(binaryString.length);
    for (let i = 0; i < binaryString.length; i++) bytes[i] = binaryString.charCodeAt(i);
    return await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
  } catch {
    return null;
  }
}

// One copy of `bitmap` (left open: the caller closes it), WebP unless `type` says otherwise. Null on failure. (A
// browser that can't write WebP gives a PNG instead: then JPEG.)
async function encode(bitmap, maxDimension = LIMITS.THUMB_MAX, quality = 0.72, type = 'image/webp') {
  try {
    const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d');
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, 0, 0, width, height);

    let blob = await canvas.convertToBlob({ type, quality });
    if (blob.type !== type) blob = await canvas.convertToBlob({ type: 'image/jpeg', quality });
    const out = new Uint8Array(await blob.arrayBuffer());
    let binaryString = '';
    for (let i = 0; i < out.length; i += 0x8000) binaryString += String.fromCharCode.apply(null, out.subarray(i, i + 0x8000));
    return (blob.type === 'image/webp' ? PREVIEW_PREFIX : 'data:image/jpeg;base64,') + btoa(binaryString);
  } catch {
    return null; // never store a full-size screenshot as a fallback
  }
}
