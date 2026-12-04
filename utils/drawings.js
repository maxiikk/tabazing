// Drawings on web pages (the Draw page tool, draw.js), kept with the page by normalized URL (as its highlights and sticky
// notes are), so they come back where they were, after a restart too, whichever tab shows the page:
//   - KEY.DRAWINGS: which pages have some ({ [key]: { url, title, t, count, bytes, rev, hidden? } }), small, read as a page
//     loads (are there any to draw?) and by the switcher (the cards' mark);
//   - drawingKey(key): one page's objects ({ items, images: [image ids] }), read only by that page;
//   - drawingImageKey(id): one image put on a page (a data: URL), written once.
// Where an object goes back to as the page changes size or content: utils/page-anchors.js (as a sticky note).

import { KEY, LIMITS } from './constants.js';
import { highlightKey } from './highlights.js';
import { withLock } from './store.js';
import { cleanAnchor } from './page-anchors.js';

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
  }
  return item;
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
// How big a page's drawings are: its objects and the images they use (`images`: { id: size }).
const pageSize = (items, images) => sizeOf(items) + [...imagesUsed(items)].reduce((total, id) => total + (images[id] || 0), 0);
// Write a page's objects and the images they use (`images`: { id: size } kept already, `added`: { id: data: URL } new ones),
// drop the images no longer used, and note the page in the index (none left: it goes from it); the pages changed longest
// ago go past the limit. Resolves to the ids of the page's images kept now.
async function writePage(index, key, url, title, items, images, added) {
  const used = imagesUsed(items);
  const kept = {};
  for (const [id, size] of Object.entries(images)) if (used.has(id)) kept[id] = size;
  const fresh = Object.entries(added).filter(([id]) => used.has(id) && !(id in kept));
  for (const [id, data] of fresh) kept[id] = data.length;
  const removals = Object.keys(images).filter((id) => !used.has(id)).map(drawingImageKey);
  const writes = {};
  if (!items.length) {
    removals.push(drawingKey(key));
    delete index[key];
  } else {
    writes[drawingKey(key)] = { items, images: kept };
    for (const [id, data] of fresh) writes[drawingImageKey(id)] = data;
    const before = index[key];
    index[key] = {
      url: url.slice(0, LIMITS.MAX_URL_KEY), title: cleanTitle(title) || (before ? before.title : ''), t: Date.now(), count: items.length,
      bytes: pageSize(items, kept), rev: newRev(), ...(before && before.hidden && { hidden: true }),
    };
  }
  for (const old of Object.keys(index).sort((first, second) => index[second].t - index[first].t).slice(LIMITS.DRAWING_PAGES_MAX)) {
    const page = await readPage(old);
    removals.push(drawingKey(old), ...Object.keys(page.images).map(drawingImageKey));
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
 * A restore (utils/backup.js): pages ([{ url, title, items, images, hidden? }]) and their drawings, added to the ones here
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
      await writePage(index, key, raw.url, raw.title, items, page.images, added);
    }
    return out;
  });
}
