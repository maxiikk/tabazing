// Chrome's offscreen document (markup/offscreen.html, opened by utils/offscreen.js): the background's service worker has no
// DOMParser and can't play sound, so it asks this page, unseen, to read the HTML of the watched pages it fetched (what the
// whole page, or the part a selector finds, says: pageText, the same reading as in an open tab) and to play the chime of a
// finished download. Firefox's background does both itself. An offscreen document has only chrome.runtime, so this imports
// nothing that touches more: the MESSAGE types are repeated as literals.
import { pageText } from './utils/page-watch.js';
import { playChime } from './utils/chime.js';

const WATCH_PARSE = 'tabazing:watch-parse'; // MESSAGE.WATCH_PARSE (utils/constants.js)
const OFFSCREEN_CHIME = 'tabazing:offscreen-chime'; // MESSAGE.OFFSCREEN_CHIME (utils/constants.js)

/** The text of `html` (`selector`: of the part it finds, '' for the whole page; null when there is no such part) and its title. */
export function parsePage(html, selector) {
  const page = new DOMParser().parseFromString(String(html || ''), 'text/html');
  return { text: pageText(selector || '', page), title: (page.title || '').trim() };
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (!message || sender.id !== chrome.runtime.id) return false;
  if (message.type === WATCH_PARSE) {
    try { respond(parsePage(message.html, message.selector)); } catch { respond({ text: null, title: '' }); }
    return false;
  }
  if (message.type === OFFSCREEN_CHIME) {
    playChime().catch(() => {}).then(() => respond({ ok: true }));
    return true;
  }
  return false;
});
