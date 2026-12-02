// Chrome's offscreen document (markup/offscreen.html, offscreen.js): its service worker has no DOMParser and can't play
// sound, so it opens this page, unseen, to read the HTML of watched pages (utils/watch-checks.js) and to play the chime of
// a finished download (utils/download-watch.js). Chrome allows one such document per extension, so both share it: each
// use holds it open, and it closes a moment after the last one ends.
import { OFFSCREEN_PAGE } from './constants.js';

export const OFFSCREEN_LINGER_MILLISECONDS = 1000; // kept open this long after the last use (another may come right after)
const REASONS = ['DOM_PARSER', 'AUDIO_PLAYBACK'];
const JUSTIFICATION = 'Reads the text of the pages the user watches for changes, and plays the sound of a finished download.';

let users = 0;
let opening = null;
let closeTimer = null;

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
    if (--users === 0) {
      closeTimer = setTimeout(() => {
        closeTimer = null;
        if (!users) chrome.offscreen.closeDocument().catch(() => {});
      }, OFFSCREEN_LINGER_MILLISECONDS);
    }
  }
}
