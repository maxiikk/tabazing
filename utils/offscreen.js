// Chrome's offscreen document (markup/offscreen.html, offscreen.js): its service worker has no DOMParser and can't play
// sound, so it opens this page, unseen, to read the HTML of watched pages (utils/watch-checks.js), to play the chime of
// a finished download (utils/download-watch.js) and to run turbo downloads (utils/turbo.js: their worker writes the file,
// a blob: address of it hands it to the downloads). Chrome allows one such document per extension, so they share it: each
// use holds it open (turbo for as long as one runs or waits to be saved), and it closes a moment after the last one ends.
import { OFFSCREEN_PAGE } from './constants.js';

export const OFFSCREEN_LINGER_MILLISECONDS = 1000; // kept open this long after the last use (another may come right after)
const REASONS = ['DOM_PARSER', 'AUDIO_PLAYBACK', 'WORKERS', 'BLOBS'];
const JUSTIFICATION = 'Reads the text of the pages the user watches for changes, plays the sound of a finished download, and runs turbo downloads (a worker writes the file, a blob hands it to the downloads).';

let users = 0;
let opening = null;
let closeTimer = null;
let held = false;

async function openOffscreen() {
  const url = chrome.runtime.getURL(OFFSCREEN_PAGE);
  if (chrome.runtime.getContexts && (await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [url] })).length) return;
  opening ||= chrome.offscreen.createDocument({ url: OFFSCREEN_PAGE, reasons: REASONS, justification: JUSTIFICATION })
    .catch((error) => { if (!/single offscreen/i.test(String(error && error.message))) throw error; })
    .finally(() => { opening = null; });
  await opening;
}

/** Runs `task` (a function giving a promise) with the offscreen document open; resolves to what it gives. */
export async function withOffscreen(task) {
  users++;
  clearTimeout(closeTimer);
  closeTimer = null;
  try {
    await openOffscreen();
    return await task();
  } finally {
    letGo();
  }
}
function letGo() {
  if (--users === 0) {
    closeTimer = setTimeout(() => {
      closeTimer = null;
      if (!users) chrome.offscreen.closeDocument().catch(() => {});
    }, OFFSCREEN_LINGER_MILLISECONDS);
  }
}
/** Keeps the document open (`hold`: turbo downloads run in it) until called again with false. Resolves once it is open. */
export async function holdOffscreen(hold) {
  if (hold && !held) { held = true; users++; clearTimeout(closeTimer); closeTimer = null; }
  else if (!hold && held) { held = false; letGo(); return; }
  if (hold) await openOffscreen();
}
