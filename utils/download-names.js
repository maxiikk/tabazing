// The names this extension gives its own downloads. Chrome drops the name and folder an extension asks downloads.download for
// while a downloads.onDeterminingFilename listener is registered, and utils/download-watch.js has one (the download rules).
// So each of the extension's downloads goes through downloadNamed, which leaves what it asked for in storage.session (any of
// the extension's pages may start one, the listener is the service worker's), and the listener gives it back (askedName).

const NAME_PREFIX = 'dn:';
const WHOLE_URL_MAX = 300;
// A data: URL can be megabytes long: its length and both ends tell it apart from any other download at the same time.
const nameKey = (url) => NAME_PREFIX + (url.length > WHOLE_URL_MAX ? url.length + ':' + url.slice(0, 120) + url.slice(-120) : url);

/** chrome.downloads.download(options), keeping the name it asks for (`filename`, a folder in it too) where Chrome drops it. */
export async function downloadNamed(options) {
  const key = options.filename && chrome.downloads.onDeterminingFilename ? nameKey(options.url) : '';
  if (key) await chrome.storage.session.set({ [key]: { filename: options.filename, conflictAction: options.conflictAction || 'uniquify' } }).catch(() => {});
  try {
    return await chrome.downloads.download(options);
  } catch (error) {
    if (key) await chrome.storage.session.remove(key).catch(() => {});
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
