// Drawings on web pages (the Draw page tool, draw.js), kept with the page by normalized URL (as its highlights and sticky
// notes are), so they come back where they were, after a restart too, whichever tab shows the page:
//   - KEY.DRAWINGS: which pages have some ({ [key]: { url, title, t, count, bytes, rev, hidden? } }), small, read as a page
//     loads (are there any to draw?) and by the switcher (the cards' mark);
//   - drawingKey(key): one page's objects ({ items, images: [image ids] }), read only by that page;
//   - drawingImageKey(id): one image put on a page (a data: URL), written once;
//   - drawingThumbnailKey(key): the page's objects in small (an SVG's text), for the switcher's Drawings;
//   - drawingPreviewKey(id): one image in small (a data: URL), for those thumbnails: a cache, made again when it is gone,
//     never in a backup.
// Where an object goes back to as the page changes size or content: utils/page-anchors.js (as a sticky note).

import { KEY, LIMITS } from './constants.js';
import { highlightKey } from './highlights.js';
import { withLock } from './store.js';
import { cleanAnchor } from './page-anchors.js';
import { drawingGeometry } from './drawing-geometry.js';

export const DRAWING_KINDS = Object.freeze(['pen', 'marker', 'line', 'arrow', 'rect', 'ellipse', 'text', 'image']);
const POINT_KINDS = ['pen', 'marker', 'line', 'arrow'];
export const DRAWING_DASHES = Object.freeze(['solid', 'dashed', 'dotted']);
export const DRAWING_PATTERNS = Object.freeze(['solid', 'hatch', 'cross', 'dots']);
export const DRAWING_PENS = Object.freeze(['smooth', 'pencil']);
export const DRAWING_FONTS = Object.freeze(['sans', 'serif', 'mono', 'hand']);
const ID = /^[a-z0-9]{6,24}$/;
const IMAGE = /^data:image\/(?:webp|jpeg|png|gif);base64,[A-Za-z0-9+/]+=*$/;
const COLOR = /^#[0-9a-f]{6}$/i;
const COORDINATE_MAX = 1_000_000;
const isTime = (value) => Number.isFinite(value) && value > 0;
const within = (value, low, high, otherwise) => (Number.isFinite(value) ? Math.min(Math.max(value, low), high) : otherwise);
const tenth = (value) => Math.round(value * 10) / 10;
const hundredth = (value) => Math.round(value * 100) / 100;
const cleanTitle = (title) => String(title || '').replace(/\s+/g, ' ').trim().slice(0, LIMITS.TITLE_MAX);
const color = (value, otherwise) => (typeof value === 'string' && COLOR.test(value) ? value.toLowerCase() : otherwise);

/** The key a page's drawings are kept under ('' for an address that can't have any): the one its highlights have. */
export const drawingPageKey = (url) => highlightKey(url);
export const drawingKey = (pageKey) => 'dw:' + pageKey;
export const drawingImageKey = (id) => 'dwi:' + id;
export const drawingThumbnailKey = (pageKey) => 'dwt:' + pageKey;
export const drawingPreviewKey = (id) => 'dwp:' + id;

// ---------------------------------------------------------------- a page's drawings in small (the switcher's Drawings)
const geometry = drawingGeometry();
const THUMBNAIL_WIDTH = 160, THUMBNAIL_HEIGHT = 100, THUMBNAIL_PAD = 6;
const THUMBNAIL_MAX = 6000; // characters of one (the objects at the bottom left out past it)
const THUMBNAIL_VERSION = 'data-version="2"'; // (one kept by an older version, its pictures grey boxes: made again)
const PICTURE_SCALE = 1000; // a picture's own units in a thumbnail (the part it shows: its viewBox)
// Where a picture goes in a thumbnail: a grey box until its picture is put in (thumbnailWithPictures).
const PICTURE_PLACE = new RegExp(`<rect data-picture="([a-z0-9]{6,24})"[^>]*/>`, 'g');
const FONT_FAMILIES = { sans: 'system-ui,sans-serif', serif: 'Georgia,serif', mono: 'ui-monospace,monospace', hand: 'cursive' };
const escapeXml = (text) => text.replace(/[&<>"]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[character]);
// One object as an SVG element's text, in the small picture's frame (`place` turns a page's x / y into it).
function thumbnailElement(item, place, scale, tolerance) {
  const number = (value) => String(Math.round(value * 10) / 10);
  const opacity = item.opacity < 1 ? ` opacity="${number(item.opacity)}"` : '';
  const width = number(Math.max(0.6, item.strokeWidth * scale));
  if (geometry.isPointKind(item.kind)) {
    const kept = item.kind === 'line' || item.kind === 'arrow' ? [0, 1] : geometry.simplify(item.points, tolerance / scale);
    const points = kept.map((i) => place(item.points[i * 2], item.points[i * 2 + 1]));
    let d = points.map((point, i) => (i ? 'L' : 'M') + number(point.x) + ' ' + number(point.y)).join('');
    if (item.kind === 'arrow' && points.length === 2) {
      const [from, to] = points, angle = Math.atan2(to.y - from.y, to.x - from.x), length = Math.max(3, item.strokeWidth * scale * 3);
      for (const side of [-0.45, 0.45]) d += `M${number(to.x)} ${number(to.y)}L${number(to.x - length * Math.cos(angle + side))} ${number(to.y - length * Math.sin(angle + side))}`;
    }
    const marker = item.kind === 'marker' ? ' stroke-opacity="0.45"' : '';
    return `<path d="${d}" fill="none" stroke="${item.stroke}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"${marker}${opacity}/>`;
  }
  const corner = place(item.x, item.y), boxWidth = item.width * scale, boxHeight = item.height * scale;
  const turn = item.rotation ? ` transform="rotate(${number(item.rotation)} ${number(corner.x + boxWidth / 2)} ${number(corner.y + boxHeight / 2)})"` : '';
  const at = `x="${number(corner.x)}" y="${number(corner.y)}"`, size = `width="${number(boxWidth)}" height="${number(boxHeight)}"`;
  const fill = item.fill || 'none', stroke = `stroke="${item.stroke}" stroke-width="${width}"`;
  if (item.kind === 'rect') return `<rect ${at} ${size} rx="${number(Math.min(item.radius || 0, item.width / 2, item.height / 2) * scale)}" fill="${fill}" ${stroke}${turn}${opacity}/>`;
  if (item.kind === 'ellipse') return `<ellipse cx="${number(corner.x + boxWidth / 2)}" cy="${number(corner.y + boxHeight / 2)}" rx="${number(boxWidth / 2)}" ry="${number(boxHeight / 2)}" fill="${fill}" ${stroke}${turn}${opacity}/>`;
  if (item.kind === 'image') {
    // (its picture's part shown: a window onto all of it, as on the page)
    const crop = geometry.cropOf(item), view = [crop.x, crop.y, crop.width, crop.height].map((value) => number(value * PICTURE_SCALE)).join(' ');
    return `<g${turn}${opacity}><svg ${at} ${size} viewBox="${view}" preserveAspectRatio="none"><rect data-picture="${item.image}" width="${PICTURE_SCALE}" height="${PICTURE_SCALE}" fill="#94a3b8" fill-opacity="0.35"/></svg></g>`;
  }
  const fontSize = item.fontSize * scale, lines = item.text.split('\n').slice(0, 4);
  const spans = lines.map((line, i) => `<tspan x="${number(corner.x)}" y="${number(corner.y + fontSize * (0.95 + i * 1.25))}">${escapeXml(line.slice(0, 80))}</tspan>`).join('');
  return `<text font-size="${number(fontSize)}" font-family="${FONT_FAMILIES[item.font] || FONT_FAMILIES.sans}" fill="${item.stroke}"${turn}${opacity}>${spans}</text>`;
}
/**
 * A page's objects (bottom one first) in small, as an SVG's text (THUMBNAIL_WIDTH × THUMBNAIL_HEIGHT, all of them fitted
 * in): strokes simpler, pictures as grey boxes where thumbnailWithPictures puts them; '' for none. Never longer than
 * THUMBNAIL_MAX (strokes made simpler still, then the objects at the bottom left out).
 */
export function drawingThumbnail(items) {
  if (!items.length) return '';
  const area = geometry.union(items.map(geometry.boundsOf));
  const scale = Math.min((THUMBNAIL_WIDTH - 2 * THUMBNAIL_PAD) / Math.max(1, area.width), (THUMBNAIL_HEIGHT - 2 * THUMBNAIL_PAD) / Math.max(1, area.height), 2);
  const left = (THUMBNAIL_WIDTH - area.width * scale) / 2, top = (THUMBNAIL_HEIGHT - area.height * scale) / 2;
  const place = (x, y) => ({ x: left + (x - area.left) * scale, y: top + (y - area.top) * scale });
  const open = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${THUMBNAIL_WIDTH} ${THUMBNAIL_HEIGHT}" width="${THUMBNAIL_WIDTH}" height="${THUMBNAIL_HEIGHT}" ${THUMBNAIL_VERSION}>`;
  let parts = [];
  for (const tolerance of [0.5, 1.5, 4]) {
    parts = items.map((item) => thumbnailElement(item, place, scale, tolerance));
    if (open.length + parts.join('').length + 6 <= THUMBNAIL_MAX) break;
  }
  let length = parts.join('').length;
  while (parts.length > 1 && open.length + length + 6 > THUMBNAIL_MAX) length -= parts.shift().length;
  return open + parts.join('') + '</svg>';
}
/** The ids of the pictures a thumbnail shows (drawingThumbnail), each once. */
export const thumbnailPictures = (svg) => [...new Set([...String(svg || '').matchAll(PICTURE_PLACE)].map((match) => match[1]))];
/** A thumbnail with its pictures (`pictures`: { [id]: data: URL }, small ones: getPicturePreviews) in their places; one not given stays a grey box. */
export const thumbnailWithPictures = (svg, pictures) => String(svg || '').replace(PICTURE_PLACE, (place, id) => (isImage(pictures[id])
  ? `<image href="${pictures[id]}" width="${PICTURE_SCALE}" height="${PICTURE_SCALE}" preserveAspectRatio="none"/>`
  : place));

/** One object as stored, from anything: null when it isn't one (no id, no kind, no points, no image). */
export function cleanDrawingItem(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !ID.test(raw.id) || !DRAWING_KINDS.includes(raw.kind)) return null;
  const item = {
    id: raw.id, kind: raw.kind,
    stroke: color(raw.stroke, '#1f2937'), fill: raw.fill === '' ? '' : color(raw.fill, ''),
    strokeWidth: hundredth(within(raw.strokeWidth, 0.5, 120, 4)),
    dash: DRAWING_DASHES.includes(raw.dash) ? raw.dash : 'solid',
    pattern: DRAWING_PATTERNS.includes(raw.pattern) ? raw.pattern : 'solid',
    opacity: hundredth(within(raw.opacity, 0, 1, 1)),
    z: Math.round(within(raw.z, 0, COORDINATE_MAX, 0)),
    viewportWidth: Math.round(within(raw.viewportWidth, 0, COORDINATE_MAX, 0)),
    anchor: cleanAnchor(raw.anchor),
    t: isTime(raw.t) ? raw.t : 0,
  };
  if (POINT_KINDS.includes(raw.kind)) {
    if (!Array.isArray(raw.points) || raw.points.length < 2) return null;
    const count = Math.min(Math.floor(raw.points.length / 2), LIMITS.DRAWING_POINTS_MAX);
    const points = [];
    for (let i = 0; i < count * 2; i++) {
      if (!Number.isFinite(raw.points[i])) return null;
      points.push(tenth(within(raw.points[i], -COORDINATE_MAX, COORDINATE_MAX, 0)));
    }
    if ((raw.kind === 'line' || raw.kind === 'arrow') && points.length !== 4) return null;
    item.points = points;
    if (raw.kind === 'pen') {
      item.pen = DRAWING_PENS.includes(raw.pen) ? raw.pen : 'smooth';
      if (Array.isArray(raw.pressures) && raw.pressures.length >= count) item.pressures = raw.pressures.slice(0, count).map((value) => hundredth(within(value, 0, 1, 0.5)));
    }
    return item;
  }
  item.x = tenth(within(raw.x, -COORDINATE_MAX, COORDINATE_MAX, 0));
  item.y = tenth(within(raw.y, -COORDINATE_MAX, COORDINATE_MAX, 0));
  item.width = tenth(within(raw.width, 1, COORDINATE_MAX, 1));
  item.height = tenth(within(raw.height, 1, COORDINATE_MAX, 1));
  if (raw.kind === 'rect') item.radius = tenth(within(raw.radius, 0, 500, 0));
  if (raw.kind === 'text') {
    item.text = typeof raw.text === 'string' ? raw.text.slice(0, LIMITS.DRAWING_TEXT_MAX) : '';
    if (!item.text.trim()) return null;
    item.fontSize = tenth(within(raw.fontSize, 6, 400, 20));
    item.font = DRAWING_FONTS.includes(raw.font) ? raw.font : 'sans';
  }
  if (raw.kind === 'image') {
    if (typeof raw.image !== 'string' || !ID.test(raw.image)) return null;
    item.image = raw.image;
    const crop = cleanCrop(raw.crop);
    if (crop) item.crop = crop;
  }
  const rotation = cleanRotation(raw.rotation);
  if (rotation) item.rotation = rotation;
  return item;
}
// A box's turn, in degrees clockwise (-180 to 180, a tenth at most): 0 when it isn't turned (left out).
function cleanRotation(value) {
  if (!Number.isFinite(value)) return 0;
  let angle = tenth(value % 360);
  if (angle > 180) angle -= 360;
  if (angle <= -180) angle += 360;
  return angle === 0 ? 0 : angle;
}
// The part of its picture an image shows ({ x, y, width, height }, parts of the whole one): null for all of it, or nonsense.
function cleanCrop(raw) {
  if (!raw || typeof raw !== 'object' || ![raw.x, raw.y, raw.width, raw.height].every(Number.isFinite)) return null;
  const part = (value) => Math.round(value * 10000) / 10000;
  const x = part(within(raw.x, 0, 0.999, 0)), y = part(within(raw.y, 0, 0.999, 0));
  const width = part(within(raw.width, 0.001, 1 - x, 1 - x)), height = part(within(raw.height, 0.001, 1 - y, 1 - y));
  if (x === 0 && y === 0 && width === 1 && height === 1) return null;
  return { x, y, width, height };
}
const isImage = (value) => typeof value === 'string' && value.length <= LIMITS.DRAWING_IMAGE_MAX && IMAGE.test(value);
const sizeOf = (items) => JSON.stringify(items).length;

/** Which pages have drawings: { [key]: { url, title, t, count, bytes, rev, hidden? } }. */
export async function getDrawingIndex() {
  const stored = (await chrome.storage.local.get(KEY.DRAWINGS))[KEY.DRAWINGS];
  const out = {};
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return out;
  for (const [key, raw] of Object.entries(stored)) {
    if (!raw || typeof raw !== 'object' || typeof raw.url !== 'string' || key.length > LIMITS.MAX_URL_KEY || !(raw.count > 0)) continue;
    out[key] = {
      url: raw.url.slice(0, LIMITS.MAX_URL_KEY), title: cleanTitle(raw.title), t: isTime(raw.t) ? raw.t : 0, count: Math.round(raw.count),
      bytes: Math.round(within(raw.bytes, 0, Number.MAX_SAFE_INTEGER, 0)), rev: typeof raw.rev === 'string' ? raw.rev : '', ...(raw.hidden === true && { hidden: true }),
    };
  }
  return out;
}
/** How many objects each page has: { [key]: count }. */
export const drawingCounts = (index) => Object.fromEntries(Object.entries(index).map(([key, page]) => [key, page.count]));

// A page's objects (bottom one first) and its images ({ id: their size }), as kept.
async function readPage(key) {
  const stored = (await chrome.storage.local.get(drawingKey(key)))[drawingKey(key)];
  const items = [], seen = new Set();
  for (const raw of stored && Array.isArray(stored.items) ? stored.items : []) {
    const item = cleanDrawingItem(raw);
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    items.push(item);
  }
  const images = {};
  if (stored && stored.images && typeof stored.images === 'object' && !Array.isArray(stored.images)) {
    for (const [id, size] of Object.entries(stored.images)) if (ID.test(id) && Number.isFinite(size)) images[id] = size;
  }
  return { items: items.sort((first, second) => first.z - second.z), images };
}
async function readImages(ids) {
  if (!ids.length) return {};
  const stored = await chrome.storage.local.get(ids.map(drawingImageKey));
  return Object.fromEntries(ids.filter((id) => isImage(stored[drawingImageKey(id)])).map((id) => [id, stored[drawingImageKey(id)]]));
}
/** A page's drawings: { items (bottom one first), images: { [id]: data: URL }, hidden, rev } (none: no items). */
export async function getDrawing(url) {
  const key = drawingPageKey(url);
  if (!key) return { items: [], images: {}, hidden: false, rev: '' };
  const [index, page] = await Promise.all([getDrawingIndex(), readPage(key)]);
  const entry = index[key];
  return { items: page.items, images: await readImages(Object.keys(page.images)), hidden: !!(entry && entry.hidden), rev: entry ? entry.rev : '' };
}

// One change to the drawings, under a lock shared with the extension's other pages.
const updateDrawings = (task) => withLock('drawings', task);
const newRev = () => Math.random().toString(36).slice(2, 10);
const imagesUsed = (items) => new Set(items.filter((item) => item.kind === 'image').map((item) => item.image));
// What an image is kept under: itself and its small one (gone together).
const imageKeys = (id) => [drawingImageKey(id), drawingPreviewKey(id)];
// How big a page's drawings are: its objects and the images they use (`images`: { id: size }).
const pageSize = (items, images) => sizeOf(items) + [...imagesUsed(items)].reduce((total, id) => total + (images[id] || 0), 0);
// Write a page's objects and the images they use (`images`: { id: size } kept already, `added`: { id: data: URL } new ones),
// drop the images no longer used, and note the page in the index (none left: it goes from it); the pages changed longest
// ago go past the limit. Resolves to the ids of the page's images kept now.
async function writePage(index, key, url, title, items, images, added, when = 0) {
  const used = imagesUsed(items);
  const kept = {};
  for (const [id, size] of Object.entries(images)) if (used.has(id)) kept[id] = size;
  const fresh = Object.entries(added).filter(([id]) => used.has(id) && !(id in kept));
  for (const [id, data] of fresh) kept[id] = data.length;
  const removals = Object.keys(images).filter((id) => !used.has(id)).flatMap(imageKeys);
  const writes = {};
  if (!items.length) {
    removals.push(drawingKey(key), drawingThumbnailKey(key));
    delete index[key];
  } else {
    writes[drawingKey(key)] = { items, images: kept };
    writes[drawingThumbnailKey(key)] = drawingThumbnail(items);
    for (const [id, data] of fresh) writes[drawingImageKey(id)] = data;
    const before = index[key];
    index[key] = {
      url: url.slice(0, LIMITS.MAX_URL_KEY), title: cleanTitle(title) || (before ? before.title : ''), t: when || Date.now(), count: items.length,
      bytes: pageSize(items, kept), rev: newRev(), ...(before && before.hidden && { hidden: true }),
    };
  }
  for (const old of Object.keys(index).sort((first, second) => index[second].t - index[first].t).slice(LIMITS.DRAWING_PAGES_MAX)) {
    const page = await readPage(old);
    removals.push(drawingKey(old), drawingThumbnailKey(old), ...Object.keys(page.images).flatMap(imageKeys));
    delete index[old];
  }
  writes[KEY.DRAWINGS] = index;
  await chrome.storage.local.set(writes);
  if (removals.length) await chrome.storage.local.remove(removals);
  return items.length ? Object.keys(kept) : [];
}

/**
 * A page's drawings changed (draw.js, through the background): `put` the objects new or changed, `remove` the ids gone,
 * `images` ({ id: data: URL }) those not kept yet. Resolves to { count, images: [ids kept], rev, full?, tooBig?, missing? }:
 * `full`: objects past LIMITS.DRAWING_ITEMS_PER_PAGE_MAX were left out; `tooBig`: the page would be over
 * LIMITS.DRAWING_PAGE_MAX (nothing changed); `missing`: images neither kept nor given (their objects left out).
 */
export function saveDrawing(url, title, { put = [], remove = [], images = {} } = {}) {
  const key = drawingPageKey(url);
  if (!key) return Promise.resolve(null);
  return updateDrawings(async () => {
    const [index, page] = await Promise.all([getDrawingIndex(), readPage(key)]);
    const byId = new Map(page.items.map((item) => [item.id, item]));
    for (const id of Array.isArray(remove) ? remove : []) byId.delete(id);
    const out = {}, missing = new Set();
    const given = Object.fromEntries(Object.entries(images && typeof images === 'object' ? images : {}).filter(([id, data]) => ID.test(id) && isImage(data)));
    for (const raw of Array.isArray(put) ? put : []) {
      const item = cleanDrawingItem(raw);
      if (!item) continue;
      if (item.kind === 'image' && !(item.image in page.images) && !given[item.image]) { missing.add(item.image); continue; }
      if (!byId.has(item.id) && byId.size >= LIMITS.DRAWING_ITEMS_PER_PAGE_MAX) { out.full = true; continue; }
      byId.set(item.id, { ...item, t: item.t || Date.now() });
    }
    const items = [...byId.values()].sort((first, second) => first.z - second.z);
    const sizes = { ...Object.fromEntries(Object.entries(given).map(([id, data]) => [id, data.length])), ...page.images };
    const entry = index[key];
    if (pageSize(items, sizes) > LIMITS.DRAWING_PAGE_MAX) return { count: page.items.length, images: Object.keys(page.images), rev: entry ? entry.rev : '', tooBig: true };
    const kept = await writePage(index, key, url, title, items, page.images, given);
    return { count: items.length, images: kept, rev: index[key] ? index[key].rev : '', ...out, ...(missing.size && { missing: [...missing] }) };
  });
}

/** The page's drawings put away (`hidden`) or shown again: resolves to whether they are hidden now, or null when it has none. */
export function setDrawingHidden(url, hidden) {
  const key = drawingPageKey(url);
  return updateDrawings(async () => {
    const index = await getDrawingIndex();
    if (!index[key]) return null;
    if (hidden) index[key].hidden = true;
    else delete index[key].hidden;
    await chrome.storage.local.set({ [KEY.DRAWINGS]: index });
    return !!hidden;
  });
}

/**
 * The pages' drawings in small (drawingThumbnail), for the switcher's Drawings: { [key]: an SVG's text }. A page drawn on
 * before they were kept (or before they showed pictures) has its own made now (and kept).
 */
export async function getDrawingThumbnails(keys) {
  if (!keys.length) return {};
  const stored = await chrome.storage.local.get(keys.map(drawingThumbnailKey));
  const out = {}, missing = [];
  for (const key of keys) {
    const svg = stored[drawingThumbnailKey(key)];
    if (typeof svg === 'string' && svg.startsWith('<svg') && svg.slice(0, svg.indexOf('>')).includes(THUMBNAIL_VERSION)) out[key] = svg; else missing.push(key);
  }
  if (missing.length) {
    await updateDrawings(async () => {
      const index = await getDrawingIndex(), writes = {};
      for (const key of missing) {
        if (!index[key]) continue;
        const page = await readPage(key);
        if (page.items.length) out[key] = writes[drawingThumbnailKey(key)] = drawingThumbnail(page.items);
      }
      if (Object.keys(writes).length) await chrome.storage.local.set(writes);
    });
  }
  return out;
}

/**
 * A page's pictures in small, for its thumbnail (thumbnailWithPictures): { [id]: data: URL }. Those not kept yet are made
 * from the picture with `make` (its data: URL → the small one's, utils/image-convert.js previewPicture) and kept while the
 * page has the picture; one gone, or that can't be made, is left out.
 */
export async function getPicturePreviews(pageKey, ids, make) {
  const wanted = [...new Set(ids)].filter((id) => ID.test(id));
  if (!wanted.length) return {};
  const stored = await chrome.storage.local.get(wanted.map(drawingPreviewKey));
  const out = {}, made = {}, missing = [];
  for (const id of wanted) {
    const kept = stored[drawingPreviewKey(id)];
    if (isImage(kept)) out[id] = kept; else missing.push(id);
  }
  for (const [id, data] of Object.entries(await readImages(missing))) {
    const small = await Promise.resolve().then(() => make(data)).catch(() => null);
    if (isImage(small)) out[id] = made[id] = small;
  }
  if (Object.keys(made).length) {
    await updateDrawings(async () => {
      const page = await readPage(pageKey); // (a picture deleted meanwhile: its small one not kept)
      const writes = Object.fromEntries(Object.entries(made).filter(([id]) => id in page.images).map(([id, data]) => [drawingPreviewKey(id), data]));
      if (Object.keys(writes).length) await chrome.storage.local.set(writes);
    }).catch(() => {}); // (the storage full: shown all the same, made again next time)
  }
  return out;
}

/**
 * A page's drawings deleted (the switcher's Drawings): resolves to what they were, to put back with mergeDrawings ({ url,
 * title, t, hidden?, items, images: { id: data: URL } }), or null when it had none.
 */
export function removeDrawing(url) {
  const key = drawingPageKey(url);
  if (!key) return Promise.resolve(null);
  return updateDrawings(async () => {
    const [index, page] = await Promise.all([getDrawingIndex(), readPage(key)]);
    const entry = index[key];
    if (!entry && !page.items.length) return null;
    const images = await readImages(Object.keys(page.images));
    delete index[key];
    await chrome.storage.local.set({ [KEY.DRAWINGS]: index });
    await chrome.storage.local.remove([drawingKey(key), drawingThumbnailKey(key), ...Object.keys(page.images).flatMap(imageKeys)]);
    return { url: entry ? entry.url : url, title: entry ? entry.title : '', t: entry ? entry.t : 0, ...(entry && entry.hidden && { hidden: true }), items: page.items, images };
  });
}

/** Every page's drawings, for a backup: [{ url, title, t, hidden?, items, images: { id: data: URL } }]. */
export async function getAllDrawings() {
  const index = await getDrawingIndex();
  const out = [];
  for (const [key, entry] of Object.entries(index)) {
    const page = await readPage(key);
    if (!page.items.length) continue;
    out.push({ url: entry.url, title: entry.title, t: entry.t, ...(entry.hidden && { hidden: true }), items: page.items, images: await readImages(Object.keys(page.images)) });
  }
  return out;
}

/**
 * A restore (utils/backup.js), or Undo in the switcher's Drawings: pages ([{ url, title, t?, items, images, hidden? }]) and their drawings, added to the ones here
 * (above them): an object the page has already (the same id) is left as it is; nothing here goes. Resolves to { added,
 * updated, skipped }.
 */
export function mergeDrawings(list) {
  return updateDrawings(async () => {
    const out = { added: 0, updated: 0, skipped: 0 };
    const index = await getDrawingIndex();
    for (const raw of Array.isArray(list) ? list : []) {
      const key = raw && typeof raw.url === 'string' ? drawingPageKey(raw.url) : '';
      if (!key || !Array.isArray(raw.items)) { out.skipped += Array.isArray(raw && raw.items) ? raw.items.length : 1; continue; }
      const page = await readPage(key);
      const items = [...page.items], ids = new Set(items.map((item) => item.id));
      const given = Object.fromEntries(Object.entries(raw.images && typeof raw.images === 'object' ? raw.images : {}).filter(([id, data]) => ID.test(id) && isImage(data)));
      const sizes = { ...page.images }, added = {};
      const top = Math.max(-1, ...items.map((item) => item.z)) + 1;
      let bytes = pageSize(items, sizes);
      for (const entry of raw.items) {
        const item = cleanDrawingItem(entry);
        if (!item || ids.has(item.id)) { out.skipped++; continue; }
        const image = item.kind === 'image' && !(item.image in sizes) ? given[item.image] : '';
        if ((item.kind === 'image' && !(item.image in sizes) && !image) || items.length >= LIMITS.DRAWING_ITEMS_PER_PAGE_MAX) { out.skipped++; continue; }
        const placed = { ...item, z: top + item.z, t: item.t && item.t <= Date.now() ? item.t : Date.now() };
        const more = JSON.stringify(placed).length + 1 + (image ? image.length : 0);
        if (bytes + more > LIMITS.DRAWING_PAGE_MAX) { out.skipped++; continue; }
        if (image) { added[item.image] = image; sizes[item.image] = image.length; }
        items.push(placed);
        bytes += more;
        ids.add(item.id);
        out.added++;
      }
      if (items.length === page.items.length) continue;
      if (!index[key] && raw.hidden === true) index[key] = { url: raw.url, title: '', t: 0, count: 0, bytes: 0, rev: '', hidden: true };
      const when = !page.items.length && Number.isFinite(raw.t) && raw.t > 0 && raw.t <= Date.now() ? raw.t : 0; // (a page back as it was: when it last changed)
      await writePage(index, key, raw.url, raw.title, items, page.images, added, when);
    }
    return out;
  });
}
