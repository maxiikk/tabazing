// The names this extension gives its own downloads. Chrome drops the name and folder an extension asks downloads.download for
// while a downloads.onDeterminingFilename listener is registered, and utils/download-watch.js has one (the download rules).
// So each of the extension's downloads goes through downloadNamed, which leaves what it asked for in storage.session (any of
// the extension's pages may start one, the listener is the service worker's), and the listener gives it back (askedName).

import { KEY } from './constants.js';
import { downloadPreferences, folderFor, downloadName } from './download-manager.js';

const NAME_PREFIX = 'dn:';
const WHOLE_URL_MAX = 300;
// A data: URL can be megabytes long: its length and both ends tell it apart from any other download at the same time.
const nameKey = (url) => NAME_PREFIX + (url.length > WHOLE_URL_MAX ? url.length + ':' + url.slice(0, 120) + url.slice(-120) : url);

// Settings -> Downloads -> Folders for one of the extension's own downloads: `filename` (else the address's name) in the
// folder chosen for it (a name with a folder of its own keeps it). Firefox asks no extension for downloads' names, so there
// it is applied as they start; Chrome's are as it asks (utils/download-watch.js), except turbo's (its blob: address knows
// no site: utils/turbo.js places them itself).
export async function folderedName(url, filename = '') {
  if (filename && /[\\/]/.test(filename)) return filename;
  const stored = (await chrome.storage.local.get(KEY.PREFERENCES).catch(() => ({})))[KEY.PREFERENCES];
  const mode = downloadPreferences(stored || {}).downloadFolders;
  const name = filename || downloadName({ url });
  if (/[\\/:]/.test(name)) return filename; // (an address that names no file: the browser names it)
  const folder = mode && mode !== 'off' && name ? folderFor(mode, { url, filename: name }) : '';
  return folder ? `${folder}/${name}` : filename;
}
async function inFolder(options) {
  if (chrome.downloads.onDeterminingFilename || !/^(https?|ftp):/i.test(options.url || '')) return options;
  const filename = await folderedName(options.url, options.filename || '');
  return filename ? { ...options, filename } : options;
}

/** chrome.downloads.download(options), keeping the name it asks for (`filename`, a folder in it too) where Chrome drops it. */
export async function downloadNamed(options) {
  options = await inFolder(options);
  const key = options.filename && chrome.downloads.onDeterminingFilename ? nameKey(options.url) : '';
  if (key) await chrome.storage.session.set({ [key]: { filename: options.filename, conflictAction: options.conflictAction || 'uniquify' } }).catch(() => {});
  try {
    return await chrome.downloads.download(options);
  } catch (error) {
    if (key) await chrome.storage.session.remove(key).catch(() => {});
    throw error;
  }
}

/** Saves a file made on one of the extension's pages (its blob: URL let go once the download has ended). → the download's id. */
export async function downloadBlob(blob, fileName) {
  const url = URL.createObjectURL(blob);
  try {
    const id = await downloadNamed({ url, filename: fileName, saveAs: false, conflictAction: 'uniquify' });
    const ended = (delta) => {
      if (delta.id !== id || !delta.state || delta.state.current === 'in_progress') return;
      chrome.downloads.onChanged.removeListener(ended);
      URL.revokeObjectURL(url);
    };
    chrome.downloads.onChanged.addListener(ended);
    return id;
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

/** What downloadNamed asked for `url` ({ filename, conflictAction }), once; null: nothing. */
export async function askedName(url) {
  if (typeof url !== 'string' || !url) return null;
  const key = nameKey(url);
  const asked = (await chrome.storage.session.get(key).catch(() => ({})))[key];
  if (!asked) return null;
  await chrome.storage.session.remove(key).catch(() => {});
  return typeof asked.filename === 'string' && asked.filename ? asked : null;
}
