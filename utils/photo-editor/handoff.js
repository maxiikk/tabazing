// Pictures on their way to the photo editor (photo-editor.js) from the background: "Edit image" in a page's right-click
// menu, "Edit" in the media downloader. The editor's tab opens at once (?pending=<key>) while the background fetches the
// picture (with the page's cookies and Referer: utils/media-downloads.js); the editor then asks for it (MESSAGE.PHOTO_EDITOR
// 'take') and gets the key it was kept under in IndexedDB (studio-handoff.js), never a canvas a web page tainted.
import { PHOTO_EDITOR_PAGE } from '../constants.js';
import { putFile } from '../studio-handoff.js';
import { dataUrlBlob } from '../favicons.js';

const pending = new Map();
const newKey = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const PENDING_MAX = 8;

/** A file name's parts from a URL or a name given: { name, extension }. */
export function pictureName(url, name = '') {
  const given = typeof name === 'string' ? name.trim() : '';
  let last = '';
  try { last = /^(https?|file):/i.test(url) ? decodeURIComponent(new URL(url).pathname.split('/').pop() || '') : ''; } catch {}
  const whole = given || last || 'image';
  const match = /^(.*?)(?:\.([a-z0-9]{2,5}))?$/i.exec(whole);
  return { name: (match[1] || 'image').slice(0, 120), extension: (match[2] || '').toLowerCase() };
}

/**
 * Opens the editor for a picture `fetchPicture()` gets ({ ok, blob } or { ok: false, tooLarge }), next to the tab `from`.
 * → the tab opened.
 */
export async function sendToEditor(fetchPicture, { url = '', name = '', from = null } = {}) {
  const key = newKey();
  const parts = pictureName(url, name);
  pending.set(key, (async () => {
    try {
      const picture = await fetchPicture();
      if (!picture || !picture.ok || !(picture.blob instanceof Blob) || !picture.blob.size) return { ok: false, reason: picture && picture.tooLarge ? 'too-large' : 'unreadable' };
      return { ok: true, file: await putFile(picture.blob, parts) };
    } catch {
      return { ok: false, reason: 'unreadable' };
    }
  })());
  while (pending.size > PENDING_MAX) pending.delete(pending.keys().next().value);
  const near = from && Number.isInteger(from.index) ? { windowId: from.windowId, index: from.index + 1, openerTabId: from.id } : {};
  return chrome.tabs.create({ url: chrome.runtime.getURL(`${PHOTO_EDITOR_PAGE}?pending=${key}`), active: true, ...near });
}

/** The editor's question about the picture it was opened for → { ok, file } or { ok: false, reason }. */
export async function takePicture(key) {
  const job = typeof key === 'string' ? pending.get(key) : null;
  if (!job) return { ok: false, reason: 'gone' };
  const answer = await job;
  pending.delete(key);
  return answer;
}

/** A data: URL's picture → { ok, blob }. */
export function dataUrlPicture(url, max) {
  if (!/^data:image\//i.test(url) || url.length > max * 1.4) return { ok: false, tooLarge: url.length > max * 1.4 };
  const blob = dataUrlBlob(url);
  return blob && blob.size ? { ok: true, blob } : { ok: false };
}
