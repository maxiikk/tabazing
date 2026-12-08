// The media downloader's Convert (switcher.js): a picture, an icon or an SVG written as PNG, JPEG, WebP, AVIF, ICO or SVG,
// at the sizes asked. Pure: the targets, the sizes, an ICO file put together from PNGs, an SVG around a picture, the tracer's
// options (utils/vendor/imagetracer.js) and the names; then the drawing and encoding on a canvas (convertPicture), the one
// place a picture is written from the downloader.
import { IMAGE_FORMATS } from './image-batch.js';
import { safeFileName, blobOfDataUrl } from './media-files.js';

/** What can be written: the canvas's formats (utils/image-batch.js IMAGE_FORMATS), an icon file and an SVG. */
export const CONVERT_TARGETS = Object.freeze(['png', 'jpeg', 'webp', 'avif', 'ico', 'svg']);
export const SVG_MODES = Object.freeze(['embed', 'trace']);
export const TRACE_DETAILS = Object.freeze(['low', 'medium', 'high']);
export const TRACE_COLORS = Object.freeze([2, 4, 8, 16, 32, 64]);
/** The sides an ICO file holds (256 is the largest it can say). */
export const ICON_SIZES = Object.freeze([16, 32, 48, 64, 128, 256]);
/** Sets of sizes often wanted: a site's favicon, an Apple touch icon, a web app's icons. */
export const SIZE_PRESETS = Object.freeze({ favicon: Object.freeze([16, 32, 48]), apple: Object.freeze([180]), pwa: Object.freeze([192, 512]) });
export const SIZE_MAX = 4096;
/** A traced picture is read at most this large (its paths are then scaled up: tracing a large one takes long). */
export const TRACE_SIDE_MAX = 512;

/** A target's MIME type and extension. */
export function targetFile(target) {
  if (target === 'ico') return { type: 'image/x-icon', extension: 'ico' };
  if (target === 'svg') return { type: 'image/svg+xml', extension: 'svg' };
  const format = IMAGE_FORMATS[target] || IMAGE_FORMATS.png;
  return { type: format.type, extension: format.extension };
}
export const isLossy = (target) => !!(IMAGE_FORMATS[target] && IMAGE_FORMATS[target].lossy);

/** The sides asked for, as numbers in order, each once, within 1…SIZE_MAX (an ICO's: within 1…256). */
export function cleanSizes(sizes, target = 'png') {
  const max = target === 'ico' ? 256 : SIZE_MAX;
  return [...new Set((Array.isArray(sizes) ? sizes : []).map((size) => Math.round(Number(size))).filter((size) => size >= 1 && size <= max))].sort((a, b) => a - b);
}

/** "16, 32 48x48" (a size typed in) as sides: [16, 32, 48]. */
export const parseSizes = (text) => String(text || '').split(/[\s,;]+/).map((part) => /^(\d{1,4})(?:[x×](\d{1,4}))?$/i.exec(part)).filter(Boolean).map((match) => Number(match[1]));

/**
 * The size a picture of `width` × `height` is drawn at for a side (its longer side made that): { width, height, canvasWidth,
 * canvasHeight: the side × side square around it when `square` (an icon), else the picture's own }. A side of 0: as it is.
 */
export function drawnSize(width, height, side, square = false) {
  const sourceWidth = Math.max(1, Math.round(width) || 1), sourceHeight = Math.max(1, Math.round(height) || 1);
  if (!side) return { width: sourceWidth, height: sourceHeight, canvasWidth: sourceWidth, canvasHeight: sourceHeight };
  const scale = side / Math.max(sourceWidth, sourceHeight);
  const drawnWidth = Math.max(1, Math.round(sourceWidth * scale)), drawnHeight = Math.max(1, Math.round(sourceHeight * scale));
  return { width: drawnWidth, height: drawnHeight, canvasWidth: square ? side : drawnWidth, canvasHeight: square ? side : drawnHeight };
}

/**
 * The files a conversion makes from one picture: [{ sides, name }]. An ICO is one file holding every side; the others, one
 * file for each side asked (the side in its name when there are several), or one at the picture's own size.
 */
export function plannedFiles(name, target, sizes) {
  const base = safeFileName(name) || 'image';
  const { extension } = targetFile(target);
  const sides = cleanSizes(sizes, target);
  if (target === 'ico') return [{ sides: sides.length ? sides : [16, 32, 48], name: `${base}.${extension}` }];
  if (sides.length <= 1) return [{ sides: sides.length ? sides : [0], name: `${base}.${extension}` }];
  return sides.map((side) => ({ sides: [side], name: `${base}-${side}x${side}.${extension}` }));
}

/**
 * An ICO file from PNGs ([{ width, height, data: Uint8Array }], each at most 256 × 256): a 6-byte header (reserved 0, type 1,
 * count), a 16-byte entry for each (width and height, 0 meaning 256; no palette; 1 plane; 32 bits; its length and where it
 * starts), then the PNGs as they are (Windows Vista and every browser read PNG entries).
 */
export function icoFile(entries) {
  const list = entries.filter((entry) => entry && entry.data && entry.data.length);
  const header = 6 + 16 * list.length;
  const total = list.reduce((sum, entry) => sum + entry.data.length, header);
  const bytes = new Uint8Array(total);
  const view = new DataView(bytes.buffer);
  view.setUint16(0, 0, true);
  view.setUint16(2, 1, true);
  view.setUint16(4, list.length, true);
  let offset = header;
  list.forEach((entry, index) => {
    const at = 6 + 16 * index;
    view.setUint8(at, entry.width >= 256 ? 0 : entry.width);
    view.setUint8(at + 1, entry.height >= 256 ? 0 : entry.height);
    view.setUint8(at + 2, 0);
    view.setUint8(at + 3, 0);
    view.setUint16(at + 4, 1, true);
    view.setUint16(at + 6, 32, true);
    view.setUint32(at + 8, entry.data.length, true);
    view.setUint32(at + 12, offset, true);
    bytes.set(entry.data, offset);
    offset += entry.data.length;
  });
  return bytes;
}

const escapeAttribute = (value) => String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
/** An SVG holding a picture exactly as it is (`href`: its data: URL), at its size. */
export function embeddedSvg({ href, width, height }) {
  const w = Math.max(1, Math.round(width)), h = Math.max(1, Math.round(height));
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">`
    + `<image width="${w}" height="${h}" href="${escapeAttribute(href)}" xlink:href="${escapeAttribute(href)}"/></svg>`;
}

/** The tracer's options for a number of colours and a detail (TRACE_DETAILS): fewer, larger paths, or more, finer ones. */
export function traceOptions({ colors = 16, detail = 'medium' } = {}) {
  const numberofcolors = TRACE_COLORS.includes(Number(colors)) ? Number(colors) : 16;
  const tuning = {
    low: { ltres: 2, qtres: 2, pathomit: 16, roundcoords: 1, blurradius: 1, blurdelta: 20 },
    medium: { ltres: 1, qtres: 1, pathomit: 8, roundcoords: 1, blurradius: 0 },
    high: { ltres: 0.5, qtres: 0.5, pathomit: 1, roundcoords: 2, blurradius: 0 },
  }[TRACE_DETAILS.includes(detail) ? detail : 'medium'];
  // (colorsampling 2: the palette is picked the same way every time, so the preview is the file saved)
  return { ...tuning, numberofcolors, colorsampling: 2, colorquantcycles: 3, mincolorratio: 0, strokewidth: 1, linefilter: false, rightangleenhance: true, viewbox: false, desc: false, scale: 1 };
}

/**
 * The tracer's SVG made to scale: a viewBox for the size it was traced at, shown at `width` × `height`, without the tracer's
 * own note (a `desc` attribute isn't valid on <svg>).
 */
export function tracedSvg(svg, { tracedWidth, tracedHeight, width, height }) {
  return String(svg).replace(/^<svg\s+width="[^"]*"\s+height="[^"]*"/, `<svg width="${Math.round(width)}" height="${Math.round(height)}" viewBox="0 0 ${tracedWidth} ${tracedHeight}"`)
    .replace(/\s+desc="Created with imagetracer\.js[^"]*"/, '');
}

/** An SVG's markup shown at another size: its root's width and height changed (a viewBox of its own size added when it has none). */
export function resizedSvg(markup, { width, height, originalWidth, originalHeight }) {
  return String(markup).replace(/<svg\b[^>]*>/i, (root) => {
    let tag = root.replace(/\s(width|height)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
    if (!/\sviewBox\s*=/i.test(tag)) tag = tag.replace(/^<svg\b/i, `<svg viewBox="0 0 ${Math.round(originalWidth)} ${Math.round(originalHeight)}"`);
    return tag.replace(/^<svg\b/i, `<svg width="${Math.round(width)}" height="${Math.round(height)}"`);
  });
}

// ------------------------------------------------------------------------------------------------ in the page: drawn
/** A data: URL's picture, decoded to be drawn: { image, width, height, type, dataUrl, blob } (an SVG without a size: `fallback`'s). */
export async function readPicture(dataUrl, fallback = {}) {
  const blob = blobOfDataUrl(dataUrl);
  const image = new Image();
  image.decoding = 'async';
  image.src = dataUrl;
  await image.decode();
  let width = image.naturalWidth, height = image.naturalHeight;
  if (!(width > 0 && height > 0)) { width = fallback.width || 512; height = fallback.height || width; }
  return { image, width, height, type: blob ? blob.type : '', dataUrl, blob };
}

const canvasOf = (width, height) => Object.assign(document.createElement('canvas'), { width, height });
function drawn(picture, side, { square = false, background = '' } = {}) {
  const size = drawnSize(picture.width, picture.height, side, square);
  const canvas = canvasOf(size.canvasWidth, size.canvasHeight);
  const context = canvas.getContext('2d');
  if (background) { context.fillStyle = background; context.fillRect(0, 0, canvas.width, canvas.height); }
  context.imageSmoothingQuality = 'high';
  context.drawImage(picture.image, (size.canvasWidth - size.width) / 2, (size.canvasHeight - size.height) / 2, size.width, size.height);
  return { canvas, context, ...size };
}
const encoded = (canvas, type, quality) => new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('encode'))), type, quality));
/** A Blob as a data: URL (what the extension's pages may show as a picture). */
export const dataUrlOf = (blob) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});
const bytesOf = async (blob) => new Uint8Array(await blob.arrayBuffer());

/**
 * A picture (readPicture) converted: [{ name, blob, width, height }], the files plannedFiles says. `options`: { target, quality
 * (10…100, for JPEG, WebP and AVIF), sizes, svgMode ('embed' | 'trace'), colors, detail }. A format the browser doesn't write
 * throws an error with `unwritable`.
 */
export async function convertPicture(picture, name, { target = 'png', quality = 90, sizes = [], svgMode = 'embed', colors = 16, detail = 'medium' } = {}, tracer = traceImage) {
  const files = [];
  const isSvg = /svg/i.test(picture.type);
  for (const plan of plannedFiles(name, target, sizes)) {
    if (target === 'ico') {
      const entries = [];
      for (const side of plan.sides) entries.push({ width: side, height: side, data: await bytesOf(await encoded(drawn(picture, side, { square: true }).canvas, 'image/png')) });
      const side = Math.max(...plan.sides);
      files.push({ name: plan.name, blob: new Blob([icoFile(entries)], { type: 'image/x-icon' }), width: side, height: side });
      continue;
    }
    const side = plan.sides[0];
    const size = drawnSize(picture.width, picture.height, side);
    if (target === 'svg') {
      let markup;
      if (isSvg && picture.blob) {
        const text = await picture.blob.text();
        markup = side ? resizedSvg(text, { ...size, originalWidth: picture.width, originalHeight: picture.height }) : text;
      } else if (svgMode === 'trace') {
        const traced = drawn(picture, Math.min(side || Math.max(picture.width, picture.height), TRACE_SIDE_MAX));
        const svg = await tracer(traced.context.getImageData(0, 0, traced.width, traced.height), traceOptions({ colors, detail }));
        markup = tracedSvg(svg, { tracedWidth: traced.width, tracedHeight: traced.height, width: size.width, height: size.height });
      } else {
        // (as it is when its size stays and it is a picture every browser shows; else drawn at the size, as PNG)
        const href = !side && /^image\/(png|jpeg|gif|webp)$/i.test(picture.type) ? picture.dataUrl : await dataUrlOf(await encoded(drawn(picture, side).canvas, 'image/png'));
        markup = embeddedSvg({ href, width: size.width, height: size.height });
      }
      files.push({ name: plan.name, blob: new Blob([markup], { type: 'image/svg+xml' }), width: size.width, height: size.height });
      continue;
    }
    const format = IMAGE_FORMATS[target] || IMAGE_FORMATS.png;
    const { canvas } = drawn(picture, side, { background: target === 'jpeg' ? '#fff' : '' }); // (JPEG has no transparency: white under it)
    const blob = await encoded(canvas, format.type, format.lossy ? Math.min(1, Math.max(0.1, quality / 100)) : undefined);
    if (blob.type !== format.type) throw Object.assign(new Error(`can't write ${target}`), { unwritable: true });
    files.push({ name: plan.name, blob, width: canvas.width, height: canvas.height });
  }
  return files;
}

// ------------------------------------------------------------------------------------------------ pictures kept in storage
// A picture put on a page with Draw is kept with the page's drawings: made no larger than it needs to be (its longest side at
// most the Storage setting's, WebP or JPEG at PICTURE_QUALITY, PNG where it has transparent parts and PNG is smaller), so
// a photo straight from a camera doesn't fill the storage.
/** The longest sides a kept picture may be given (Settings -> Storage), and the one it has until changed. */
export const PICTURE_SIDES = Object.freeze([1024, 2048, 4096]);
export const PICTURE_SIDE = 2048;
export const PICTURE_QUALITY = 0.85;
const PICTURE_QUALITIES = Object.freeze([PICTURE_QUALITY, 0.74, 0.6]); // tried in turn while too big, then the picture made smaller
const KEPT_TYPES = Object.freeze(['image/webp', 'image/jpeg', 'image/png', 'image/gif']); // what a drawing may keep (utils/drawings.js)

/** The size a picture is kept at: { width, height, resized } (its longest side made `side` when it is longer). */
export function keptSize(width, height, side) {
  const sourceWidth = Math.max(1, Math.round(width) || 1), sourceHeight = Math.max(1, Math.round(height) || 1);
  if (!(side > 0) || Math.max(sourceWidth, sourceHeight) <= side) return { width: sourceWidth, height: sourceHeight, resized: false };
  const { width: keptWidth, height: keptHeight } = drawnSize(sourceWidth, sourceHeight, side);
  return { width: keptWidth, height: keptHeight, resized: true };
}
/** The types a picture is written as to be kept: WebP, then JPEG (no transparency) or PNG (keeping it). */
export const pictureTypes = (transparent) => (transparent ? ['image/webp', 'image/png'] : ['image/webp', 'image/jpeg']);
/** How long a file of `bytes` is as a data: URL (what storage keeps). */
export const dataUrlLength = (type, bytes) => `data:${type};base64,`.length + 4 * Math.ceil(bytes / 3);
/**
 * The one to keep: the smallest of `candidates` ([{ type, bytes }]) and `original` (when given: it needs no resizing and is
 * a type a drawing keeps; kept when it's no bigger) whose data: URL is at most `max` characters; null when none is.
 */
export function pickPicture(candidates, original = null, max = Infinity) {
  const fits = (entry) => entry && KEPT_TYPES.includes(entry.type) && dataUrlLength(entry.type, entry.bytes) <= max;
  const best = candidates.filter(fits).sort((first, second) => first.bytes - second.bytes)[0] || null;
  if (fits(original) && (!best || original.bytes <= best.bytes)) return original;
  return best;
}

const hasAlpha = (pixels) => { for (let i = 3; i < pixels.length; i += 4) if (pixels[i] < 255) return true; return false; };
function surface(width, height) {
  if (typeof OffscreenCanvas === 'function') {
    const canvas = new OffscreenCanvas(width, height);
    return { canvas, context: canvas.getContext('2d'), write: (type, quality) => canvas.convertToBlob({ type, quality }) };
  }
  const canvas = canvasOf(width, height);
  return { canvas, context: canvas.getContext('2d'), write: (type, quality) => encoded(canvas, type, quality) };
}
/**
 * A picture (a Blob) made fit to keep: { blob, type, width, height, bytes, before (its own size, bytes), resized, reduced
 * (smaller than it was) }; null when even the smallest try is over `max` characters as a data: URL. Its longest side at
 * most `side`; written at PICTURE_QUALITY, then plainer, then smaller while too big. Runs in a page or a worker.
 */
export async function shrinkPicture(blob, { side = PICTURE_SIDE, max = Infinity } = {}) {
  const bitmap = await createImageBitmap(blob);
  const natural = { width: bitmap.width, height: bitmap.height };
  try {
    // (transparent parts: looked for on a small copy; a JPEG has none)
    let transparent = false;
    if (!/jpe?g/i.test(blob.type)) {
      const small = drawnSize(natural.width, natural.height, Math.min(256, Math.max(natural.width, natural.height)));
      const probe = surface(small.width, small.height);
      probe.context.drawImage(bitmap, 0, 0, probe.canvas.width, probe.canvas.height);
      transparent = hasAlpha(probe.context.getImageData(0, 0, probe.canvas.width, probe.canvas.height).data);
    }
    let limit = PICTURE_SIDES.includes(side) ? side : PICTURE_SIDE;
    for (let tries = 0; tries < 6; tries++) {
      const size = keptSize(natural.width, natural.height, limit);
      const { context, write } = surface(size.width, size.height);
      context.imageSmoothingQuality = 'high';
      context.drawImage(bitmap, 0, 0, size.width, size.height);
      const original = !size.resized ? { type: blob.type, bytes: blob.size, blob } : null;
      let png = null;
      for (const quality of PICTURE_QUALITIES) {
        const candidates = [];
        for (const type of pictureTypes(transparent)) {
          if (type === 'image/png') { png ||= await write(type).catch(() => null); if (png && png.type === type) candidates.push({ type, bytes: png.size, blob: png }); continue; }
          const written = await write(type, quality).catch(() => null);
          if (written && written.type === type) candidates.push({ type, bytes: written.size, blob: written });
        }
        const pick = pickPicture(candidates, original, max);
        if (pick) {
          const resized = size.resized || tries > 0;
          return { blob: pick.blob, type: pick.type, width: size.width, height: size.height, bytes: pick.bytes, before: blob.size, resized, reduced: pick.bytes < blob.size };
        }
      }
      limit = Math.max(1, Math.round(Math.max(size.width, size.height) * 0.7));
    }
    return null;
  } finally { if (typeof bitmap.close === 'function') bitmap.close(); }
}

/** A Blob as a data: URL, in a page or a worker (the background's service worker included). */
export async function dataUrlOfBlob(blob) {
  if (typeof FileReader === 'function') return dataUrlOf(blob);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${blob.type};base64,${btoa(binary)}`;
}

/** The longest side of a kept picture's small one (the switcher's Drawings' thumbnails, sharp at twice their size). */
const PREVIEW_SIDE = 256;
const PREVIEW_QUALITY = 0.8;
/**
 * A kept picture (a Blob) in small, as a Blob: its longest side at most `side`, WebP where the browser writes it, else JPEG
 * (PNG when it has transparent parts).
 */
export async function previewPicture(blob, side = PREVIEW_SIDE) {
  const bitmap = await createImageBitmap(blob);
  try {
    const size = keptSize(bitmap.width, bitmap.height, side);
    const { context, write } = surface(size.width, size.height);
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, 0, 0, size.width, size.height);
    const webp = await write('image/webp', PREVIEW_QUALITY).catch(() => null);
    if (webp && webp.type === 'image/webp') return webp;
    return hasAlpha(context.getImageData(0, 0, size.width, size.height).data) ? write('image/png') : write('image/jpeg', PREVIEW_QUALITY);
  } finally { if (typeof bitmap.close === 'function') bitmap.close(); }
}

// The tracer, in a worker (utils/trace-worker.js); here when a worker can't be made.
let traceWorker = null, traceWorkerFailed = false, traceCalls = 0;
const tracePending = new Map();
const traceHere = async (imageData, options) => {
  const loaded = await import('./vendor/imagetracer.js');
  // (a page or a worker gets it as self.ImageTracer; where `module` is defined, the UMD file exports it instead)
  return (globalThis.ImageTracer || loaded.default).imagedataToSVG(imageData, options);
};
/** A picture's pixels (ImageData) traced as SVG markup, with the tracer's options (traceOptions). */
export function traceImage(imageData, options) {
  if (traceWorkerFailed || typeof Worker !== 'function') return traceHere(imageData, options);
  try {
    if (!traceWorker) {
      traceWorker = new Worker(new URL('./trace-worker.js', import.meta.url), { type: 'module' });
      traceWorker.onmessage = ({ data }) => {
        const pending = tracePending.get(data.id);
        if (!pending) return;
        tracePending.delete(data.id);
        if (data.error) pending.reject(new Error(data.error)); else pending.resolve(data.svg);
      };
      traceWorker.onerror = (event) => {
        if (event && event.preventDefault) event.preventDefault();
        traceWorkerFailed = true;
        traceWorker = null;
        for (const [id, pending] of tracePending) { tracePending.delete(id); traceHere(pending.imageData, pending.options).then(pending.resolve, pending.reject); }
      };
    }
    const id = ++traceCalls;
    return new Promise((resolve, reject) => {
      tracePending.set(id, { resolve, reject, imageData, options });
      traceWorker.postMessage({ id, image: imageData, options });
    });
  } catch {
    traceWorkerFailed = true;
    return traceHere(imageData, options);
  }
}
