// Files going to and from the Media studio (studio.js): the download manager (download.js, download-list.js) hands it a file it
// has, the studio hands the download manager a file to export. Both are extension pages, but either may not be open yet, so
// the file waits in IndexedDB (the browser keeps it on disk, not in memory) under a key the other page is given; the pages
// open already talk over a BroadcastChannel (STUDIO_CHANNEL):
//   download manager -> studio  { type: 'open', key }                       a file to edit (an open studio answers 'opened')
//   studio -> any                { type: 'opened', key }
//   download manager -> studio  { type: 'progress', job, fraction } · { type: 'exported', job, size, attempts, target }
//                               · { type: 'failed', job, error } · { type: 'cancelled', job }
//   studio -> download manager  { type: 'cancel', job }
// Many pictures for the batch image tools (images.js) wait together, under one key (putFiles / getFiles).
import { STUDIO_PAGE, IMAGES_PAGE, PHOTO_EDITOR_PAGE, DOWNLOAD_PAGE, downloadJobKey } from './constants.js';

export const STUDIO_CHANNEL = 'media-studio';
const DATABASE = 'media-studio';
const STORE = 'files';
const KEEP_MAX = 40;                         // files kept at most (the oldest go first): each clip joined waits as one
const KEEP_MILLISECONDS = 24 * 60 * 60 * 1000; // and none longer than a day
const ANSWER_MILLISECONDS = 400;

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function withStore(mode, work) {
  const database = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(STORE, mode);
      const result = work(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(result && 'result' in result ? result.result : undefined);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

const newKey = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/** Keeps a file for the other page: { blob, name, extension } → its key. Files past KEEP_MAX or a day old go. */
export function putFile(blob, { name = 'media', extension = '' } = {}) {
  return keep({ blob, name, extension });
}
/** Keeps pictures for the batch image tools, together: [{ blob, name, extension, site, date }] → their key. */
export function putFiles(files) {
  return keep({ files: files.map(({ blob, name = 'image', extension = '', site = '', date = 0 }) => ({ blob, name, extension, site, date })) });
}
async function keep(entry) {
  const key = newKey();
  const entries = await withStore('readonly', (store) => store.getAll()).catch(() => []);
  const keys = await withStore('readonly', (store) => store.getAllKeys()).catch(() => []);
  const now = Date.now();
  const old = keys.map((stored, index) => ({ key: stored, at: (entries[index] && entries[index].at) || 0 }))
    .sort((a, b) => b.at - a.at)
    .filter((entry, index) => index >= KEEP_MAX - 1 || now - entry.at > KEEP_MILLISECONDS);
  await withStore('readwrite', (store) => {
    for (const entry of old) store.delete(entry.key);
    store.put({ ...entry, at: now }, key);
  });
  return key;
}

/** A file kept: { blob, name, extension, at }, or null when it is gone. */
export async function getFile(key) {
  if (typeof key !== 'string' || !key) return null;
  const entry = await withStore('readonly', (store) => store.get(key)).catch(() => null);
  return entry && entry.blob instanceof Blob ? entry : null;
}
/** The pictures kept together (putFiles): [{ blob, name, extension, site, date }], or [] when they are gone. */
export async function getFiles(key) {
  if (typeof key !== 'string' || !key) return [];
  const entry = await withStore('readonly', (store) => store.get(key)).catch(() => null);
  return entry && Array.isArray(entry.files) ? entry.files.filter((file) => file && file.blob instanceof Blob) : [];
}

// The download manager's last media files, by download id, while its page is open (download.js keeps them, download-list.js
// opens them: one page, so one copy of this module): what "Edit in Media studio" opens without asking for the file.
const KEPT_MAX = 3;
const kept = new Map();
export function keepFile(id, file) {
  kept.delete(id);
  kept.set(id, file);
  while (kept.size > KEPT_MAX) kept.delete(kept.keys().next().value);
}
export const keptFile = (id) => kept.get(id) || null;

/** The pages' channel (each page makes its own). */
export const studioChannel = () => new BroadcastChannel(STUDIO_CHANNEL);

/**
 * Opens a file in the Media studio: the one open already (it answers on the channel and comes to the front), else a new
 * tab. `from`: the tab to open it next to.
 */
export async function openInStudio(blob, { name, extension } = {}, from = null) {
  const key = await putFile(blob, { name, extension });
  const channel = studioChannel();
  try {
    const answered = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), ANSWER_MILLISECONDS);
      channel.onmessage = (event) => {
        if (event.data && event.data.type === 'opened' && event.data.key === key) { clearTimeout(timer); resolve(true); }
      };
      channel.postMessage({ type: 'open', key });
    });
    if (!answered) await openStudioPage(`?file=${key}`, from);
  } finally {
    channel.close();
  }
  return key;
}

/** The studio in a new tab, next to `from` (`query`: ?file=<key> to open one, ?pick=<name> to ask for one). */
export function openStudioPage(query = '', from = null) {
  return openPage(STUDIO_PAGE + query, from);
}
/** The batch image tools in a new tab, next to `from`, with the pictures kept as `key` (putFiles). */
export function openImagesPage(key, from = null) {
  return openPage(`${IMAGES_PAGE}?files=${key}`, from);
}
/** One picture in the photo editor, in a new tab next to `from`. */
export async function openPhotoEditor(blob, { name, extension } = {}, from = null) {
  return openPage(`${PHOTO_EDITOR_PAGE}?file=${await putFile(blob, { name, extension })}`, from);
}
async function openPage(path, from) {
  const near = from || (chrome.tabs.getCurrent ? await chrome.tabs.getCurrent().catch(() => null) : null);
  return chrome.tabs.create({ url: chrome.runtime.getURL(path), active: true, ...(near && Number.isInteger(near.index) ? { windowId: near.windowId, index: near.index + 1 } : {}) });
}

/**
 * Exports through the download manager: the job (download.js runs it like a download, its progress on the channel) for a file
 * kept as `key`, saved as `name`.`extension`. Opens the download manager in the background when it isn't open. → the job's id.
 */
export async function exportJob({ key, name, extension, kind, edit, source }) {
  const id = `studio${newKey()}`;
  await chrome.storage.session.set({
    [downloadJobKey(id)]: { id, url: `studio:${key}`, name, extension, kind, format: extension, size: 0, folder: '', conflict: 'uniquify', created: Date.now(), studioExport: { key, edit, source } },
  });
  const url = chrome.runtime.getURL(DOWNLOAD_PAGE);
  const open = await chrome.tabs.query({ url }).catch(() => []);
  if (!open.length) {
    const own = chrome.tabs.getCurrent ? await chrome.tabs.getCurrent().catch(() => null) : null;
    await chrome.tabs.create({ url, active: false, ...(own ? { windowId: own.windowId, index: own.index + 1 } : {}) });
  }
  return id;
}
