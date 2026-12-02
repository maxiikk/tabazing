// Chrome's offscreen document (markup/offscreen.html): the background's service worker has no DOMParser, so it opens this
// page, unseen, to read the HTML of the watched pages it fetched: what the whole page, or the part a selector finds, says
// (pageText, the same reading as in an open tab). Firefox's background reads them itself. An offscreen document has
// only chrome.runtime, so this imports nothing that touches more: MESSAGE.WATCH_PARSE is repeated as a literal.
import { pageText } from './utils/page-watch.js';

const WATCH_PARSE = 'tabazing:watch-parse'; // MESSAGE.WATCH_PARSE (utils/constants.js)

/** The text of `html` (`selector`: of the part it finds, '' for the whole page; null when there is no such part) and its title. */
export function parsePage(html, selector) {
  const page = new DOMParser().parseFromString(String(html || ''), 'text/html');
  return { text: pageText(selector || '', page), title: (page.title || '').trim() };
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (!message || message.type !== WATCH_PARSE || sender.id !== chrome.runtime.id) return false;
  try { respond(parsePage(message.html, message.selector)); } catch { respond({ text: null, title: '' }); }
  return false;
});
