// Page errors (a page tool): passes what went wrong on the page (error-hook.js, in the page's world) on to the background
// (classic content script, isolated world: the only side that can talk to the extension). Registered for every page's
// top frame only while Page errors collects.
//
// Security: the page can dispatch this event itself, with anything in it. The text is passed on as is, and the background
// treats it as untrusted: it parses and checks it, and keeps it for this tab only.
//
// Idempotent, like media-relay.js: a live copy makes later copies no-ops; one orphaned by an extension reload is replaced.
(() => {
  const EVENT = 'tabazing:page-errors'; // error-hook.js's event; also MESSAGE.PAGE_ERRORS in utils/constants.js
  const REPORT_MAX = 200000; // keep in sync with PAGE_ERRORS_REPORT_MAX in utils/page-errors.js
  const alive = () => { try { return !!chrome.runtime.id; } catch { return false; } };
  const existing = window.__tabazingPageErrors;
  if (existing && existing.alive()) return;
  if (existing) document.removeEventListener(EVENT, existing.onReport, true);

  function onReport(event) {
    if (!alive()) { document.removeEventListener(EVENT, onReport, true); return; }
    const report = event.detail;
    if (typeof report !== 'string' || !report || report.length > REPORT_MAX) return;
    chrome.runtime.sendMessage({ type: EVENT, action: 'report', report }).catch(() => {});
  }
  document.addEventListener(EVENT, onReport, true);
  window.__tabazingPageErrors = { alive, onReport };
})();
