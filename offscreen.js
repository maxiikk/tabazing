// Chrome's offscreen document (markup/offscreen.html, opened by utils/offscreen.js): the background's service worker has no
// DOMParser and can't play sound, so it asks this page, unseen, to read the HTML of the watched pages it fetched (what the
// whole page, or the part a selector finds, says: pageText, the same reading as in an open tab) and of the gallery pages it
// crawls (Download gallery…: utils/gallery.js), to play the chime of a
// finished download, and to run turbo downloads (a worker, blob: addresses). Firefox's background does all of it itself. An
// offscreen document has only chrome.runtime, so this imports nothing that touches more: the MESSAGE types are repeated as
// literals.
import { pageText } from './utils/page-watch.js';
import { playChime } from './utils/chime.js';
import { createTurboHost } from './utils/turbo-host.js';
import { createRecordHost, recordCommand } from './utils/record-host.js';
import { readGalleryPage } from './utils/gallery.js';

const WATCH_PARSE = 'tabazing:watch-parse'; // MESSAGE.WATCH_PARSE (utils/constants.js)
const GALLERY_PARSE = 'tabazing:gallery-parse'; // MESSAGE.GALLERY_PARSE (utils/constants.js)
const OFFSCREEN_CHIME = 'tabazing:offscreen-chime'; // MESSAGE.OFFSCREEN_CHIME (utils/constants.js)
const TURBO_HOST = 'tabazing:turbo-host'; // MESSAGE.TURBO_HOST (utils/constants.js)
const TURBO_REPORT = 'tabazing:turbo-report'; // MESSAGE.TURBO_REPORT (utils/constants.js)
const RECORD_HOST = 'tabazing:record-host'; // MESSAGE.RECORD_HOST (utils/constants.js)
const RECORD_REPORT = 'tabazing:record-report'; // MESSAGE.RECORD_REPORT (utils/constants.js)

// Turbo downloads run here (utils/turbo-host.js): the service worker may be stopped while they do; what they tell wakes it.
const turbo = createTurboHost({ report: (report) => chrome.runtime.sendMessage({ type: TURBO_REPORT, report }).catch(() => {}) });
// ...and live stream recordings (utils/record-host.js), the same way.
const recorder = createRecordHost({ report: (report) => chrome.runtime.sendMessage({ type: RECORD_REPORT, report }).catch(() => {}) });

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
  if (message.type === GALLERY_PARSE) {
    // (a page of a gallery: its pictures and its next page, utils/gallery-crawl.js)
    try { respond(readGalleryPage(new DOMParser().parseFromString(String(message.html || ''), 'text/html'), String(message.url || ''), message.options || {})); } catch { respond(null); }
    return false;
  }
  if (message.type === OFFSCREEN_CHIME) {
    playChime().catch(() => {}).then(() => respond({ ok: true }));
    return true;
  }
  if (message.type === TURBO_HOST) {
    respond(turboCommand(turbo, message));
    return false;
  }
  if (message.type === RECORD_HOST) {
    respond(recordCommand(recorder, message));
    return false;
  }
  return false;
});

/** One of the background's commands to the turbo downloads (MESSAGE.TURBO_HOST); what it answers. */
export function turboCommand(host, message) {
  if (message.command === 'start' && message.job) { host.start(message.job, message.settings); return { ok: true }; }
  if (message.command === 'stop') return { ok: host.stop(message.id, message.reason) };
  if (message.command === 'release') { host.release(message.id); return { ok: true }; }
  if (message.command === 'limit') { host.limit(message.bytesPerSecond); return { ok: true }; }
  if (message.command === 'list') return { ok: true, ...host.list() };
  return { ok: false };
}
