// The batch image tools (images.js) in numbers: the formats pictures are written in, their new size, their new names from
// a pattern (utils/zip.js uniqueNames makes them different from each other).
import { safeFileName } from './media-files.js';

/** The formats written ('keep': each picture's own, when the browser writes it, else PNG); `lossy` ones take a quality. */
export const IMAGE_FORMATS = Object.freeze({
  png: { type: 'image/png', extension: 'png', lossy: false },
  jpeg: { type: 'image/jpeg', extension: 'jpg', lossy: true },
  webp: { type: 'image/webp', extension: 'webp', lossy: true },
  avif: { type: 'image/avif', extension: 'avif', lossy: true },
});
export const RESIZE_MODES = Object.freeze(['none', 'fit', 'exact', 'percent']);
export const RENAME_TOKENS = Object.freeze(['{name}', '{n}', '{date}', '{width}x{height}', '{site}']);

/** The format of a MIME type ('image/jpeg' → 'jpeg'), or '' for one not written. */
export const formatOfType = (type) => Object.keys(IMAGE_FORMATS).find((format) => IMAGE_FORMATS[format].type === String(type).toLowerCase().replace('image/jpg', 'image/jpeg')) || '';

/** The formats this browser writes (a canvas asked for one it doesn't write gives a PNG). */
export async function writableFormats() {
  if (typeof OffscreenCanvas !== 'function') return ['png'];
  const canvas = new OffscreenCanvas(2, 2);
  canvas.getContext('2d').fillRect(0, 0, 1, 1);
  const found = [];
  for (const [format, { type }] of Object.entries(IMAGE_FORMATS)) {
    const blob = await canvas.convertToBlob({ type }).catch(() => null);
    if (blob && blob.type === type) found.push(format);
  }
  return found;
}

/** The format a picture of MIME `type` is written in: `chosen`, or for 'keep' its own when `writable` has it, else PNG. */
export function outputFormat(chosen, type, writable) {
  if (chosen !== 'keep') return chosen;
  const own = formatOfType(type);
  return own && writable.includes(own) ? own : 'png';
}

/**
 * A picture's new size: { width, height }. `resize`: { mode: 'none' | 'fit' (within width × height, its shape kept) |
 * 'exact' | 'percent', width, height, percent, upscale (false: never larger than it is) }.
 */
export function resizedSize(width, height, { mode = 'none', width: wantedWidth = 0, height: wantedHeight = 0, percent = 100, upscale = false } = {}) {
  let newWidth = width, newHeight = height;
  if (mode === 'percent') { newWidth = (width * percent) / 100; newHeight = (height * percent) / 100; }
  else if (mode === 'fit' && (wantedWidth > 0 || wantedHeight > 0)) {
    const scale = Math.min(wantedWidth > 0 ? wantedWidth / width : Infinity, wantedHeight > 0 ? wantedHeight / height : Infinity);
    newWidth = width * scale;
    newHeight = height * scale;
  } else if (mode === 'exact' && (wantedWidth > 0 || wantedHeight > 0)) {
    newWidth = wantedWidth > 0 ? wantedWidth : (width * wantedHeight) / height;
    newHeight = wantedHeight > 0 ? wantedHeight : (height * wantedWidth) / width;
  }
  if (!upscale && mode !== 'exact' && newWidth > width) { newWidth = width; newHeight = height; }
  if (!upscale && mode === 'exact') { newWidth = Math.min(newWidth, width); newHeight = Math.min(newHeight, height); }
  return { width: Math.max(1, Math.round(newWidth)), height: Math.max(1, Math.round(newHeight)) };
}

/** A local date as YYYY-MM-DD. */
const isoDate = (time) => {
  const date = new Date(time);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

/**
 * A new name (without its extension) from a pattern: {name} the old one, {n} its place (1, 2… padded to the count's
 * digits), {date} (YYYY-MM-DD: when the file was made, else today), {width} and {height} its new size, {site} where it came
 * from (empty for a file of this computer). Safe as a file name; the old name when nothing is left.
 */
export function renamed(pattern, { name, index, count, date = Date.now(), width, height, site = '' }) {
  const values = { name, n: String(index + 1).padStart(String(Math.max(1, count)).length, '0'), date: isoDate(date), width: String(width), height: String(height), site };
  const text = String(pattern || '{name}').replace(/\{(name|n|date|width|height|site)\}/g, (_, token) => values[token]);
  const cleaned = text.replace(/\s+/g, ' ').replace(/(\s*[-_]\s*)(?:[-_]\s*)+/g, '$1').replace(/^[\s\-_.]+|[\s\-_.]+$/g, '');
  return safeFileName(cleaned) || safeFileName(name) || 'image';
}

/** The site of an address, without "www." ('' for none). */
export function siteOf(url) {
  try { return /^https?:$/.test(new URL(url).protocol) ? new URL(url).hostname.replace(/^www\./, '') : ''; } catch { return ''; }
}
