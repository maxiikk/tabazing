// The download manager's own downloads, the background's side: the one way the extension starts a download of a file
// (the media downloader, the plan, the download page's "Add"): in turbo where asked (utils/turbo.js), else by the browser,
// either way in the folder Settings choose (utils/download-names.js). And the download page's buttons for turbo, the plan,
// live stream recordings (utils/recordings.js) and "Try the failed again" (MESSAGE.DOWNLOADS; 'retry' and 'again' are utils/download-watch.js's).
import { downloadNamed } from './download-names.js';
import { startTurbo, turboAction } from './turbo.js';
import { recordAction } from './recordings.js';
import { planAction } from './download-planner.js';
import { retryFailed } from './download-resume.js';

let hooks = { preferences: async () => ({}), referer: async () => {}, tab() {} };

/**
 * Downloads a file: { url, filename?, conflictAction?, referrer?, saveAs?, turbo? (default: Settings), tabId? (the tab it
 * came from: its notes go there), planId? }. → { ok, id? (the browser's), turbo? (the turbo download's) }.
 */
export async function startDownload(options) {
  const preferences = await hooks.preferences();
  const turbo = options.turbo === undefined ? preferences.downloadTurbo === true : options.turbo === true;
  if (Number.isInteger(options.tabId)) hooks.tab(options.url, options.tabId);
  if (turbo && !options.saveAs && /^https?:\/\//i.test(options.url || '')) {
    const id = await startTurbo(options);
    if (id) return { ok: true, turbo: id };
  }
  if (options.referrer) await hooks.referer([options.url], options.referrer).catch(() => {});
  const request = { url: options.url, conflictAction: options.conflictAction || 'uniquify' };
  if (options.filename) request.filename = options.filename;
  if (options.saveAs) request.saveAs = true;
  try { return { ok: true, id: await downloadNamed(request) }; } catch { return { ok: false }; }
}

/** MESSAGE.DOWNLOADS's actions of the manager's own: undefined for those it doesn't know. */
export async function downloadCenterAction(message) {
  const action = String(message.action || '');
  if (action.startsWith('turbo-')) return turboAction(message);
  if (action.startsWith('record-')) return recordAction(message);
  if (action.startsWith('plan-')) return planAction(message);
  if (action === 'retry-failed') return { ok: true, count: await retryFailed() };
  if (action === 'add' && message.download && typeof message.download.url === 'string' && /^(https?|ftp):\/\//i.test(message.download.url)) {
    const { url, filename, turbo, referrer } = message.download;
    return startDownload({ url, filename: typeof filename === 'string' ? filename : '', turbo: turbo === true, referrer: typeof referrer === 'string' ? referrer : '' });
  }
  return undefined;
}

/** Starts it: `preferences()`, `referer(urls, referrer)`, `tab(url, tabId)` (the tab a download came from). */
export function watchCenter(options) {
  hooks = { ...hooks, ...options };
}
