// utils/drawings.js: drawings kept by page (an index of the pages that have some, each page's objects, each image apart),
// changed by what the page saves (new or changed objects, gone ones, new images), within their limits; backed up and
// restored (a restore only adds).
import { describe, it, expect, vi } from 'vitest';
import { KEY, LIMITS } from '../../utils/constants.js';
import {
  cleanDrawingItem, drawingPageKey, drawingKey, drawingImageKey, getDrawingIndex, getDrawing, saveDrawing, setDrawingHidden, drawingCounts, getAllDrawings, mergeDrawings,
  drawingThumbnailKey, drawingThumbnail, getDrawingThumbnails, removeDrawing, thumbnailPictures, thumbnailWithPictures, getPicturePreviews, drawingPreviewKey,
} from '../../utils/drawings.js';

const URL = 'https://example.com/docs?b=2&a=1#intro';
const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const pen = (more) => ({ id: 'pen00001', kind: 'pen', points: [10, 10, 20, 25.55, 30, 10], pressures: [0.2, 0.5, 0.9], stroke: '#FF0000', strokeWidth: 4, z: 0, ...more });
const square = (more) => ({ id: 'rect0001', kind: 'rect', x: 100, y: 100, width: 50, height: 40, fill: '#00ff00', pattern: 'hatch', opacity: 0.5, radius: 6, z: 1, ...more });
const picture = (more) => ({ id: 'image001', kind: 'image', x: 0, y: 0, width: 300, height: 200, image: 'picture01', z: 2, ...more });
const stored = async () => chrome.storage.local.get(null);

describe('an object as kept', () => {
  it('keeps what each kind has, in range; drops what isn’t one', () => {
    expect(cleanDrawingItem(pen())).toMatchObject({ kind: 'pen', points: [10, 10, 20, 25.6, 30, 10], pressures: [0.2, 0.5, 0.9], stroke: '#ff0000', pen: 'smooth', dash: 'solid', opacity: 1 });
    expect(cleanDrawingItem(square())).toMatchObject({ x: 100, width: 50, fill: '#00ff00', pattern: 'hatch', opacity: 0.5, radius: 6 });
    expect(cleanDrawingItem(square({ opacity: 7, strokeWidth: 999, fill: 'red', dash: 'wavy' }))).toMatchObject({ opacity: 1, strokeWidth: 120, fill: '', dash: 'solid' });
    expect(cleanDrawingItem({ id: 'text0001', kind: 'text', x: 0, y: 0, width: 80, height: 20, text: 'Hello', fontSize: 18, font: 'hand' })).toMatchObject({ text: 'Hello', fontSize: 18, font: 'hand' });
    expect(cleanDrawingItem({ id: 'text0001', kind: 'text', x: 0, y: 0, width: 80, height: 20, text: '  ' })).toBeNull();
    expect(cleanDrawingItem({ id: 'line0001', kind: 'line', points: [0, 0, 1, 1, 2, 2] })).toBeNull(); // (a line has two ends)
    expect(cleanDrawingItem(pen({ points: [1, 'x'] }))).toBeNull();
    expect(cleanDrawingItem(pen({ id: 'NO' }))).toBeNull();
    expect(cleanDrawingItem(pen({ kind: 'blob' }))).toBeNull();
    expect(cleanDrawingItem(picture({ image: '../x' }))).toBeNull();
    expect(cleanDrawingItem(pen({ points: Array(2 * LIMITS.DRAWING_POINTS_MAX + 10).fill(1) })).points).toHaveLength(2 * LIMITS.DRAWING_POINTS_MAX);
  });

  it('a box keeps its turn (to a tenth, -180 to 180; none when upright); a picture the part of it it shows (none for all of it)', () => {
    expect(cleanDrawingItem(square({ rotation: 30.04 })).rotation).toBe(30);
    expect(cleanDrawingItem(square({ rotation: 270 })).rotation).toBe(-90);
    expect(cleanDrawingItem(square({ rotation: -180 })).rotation).toBe(180);
    expect(cleanDrawingItem(square({ rotation: 360 }))).not.toHaveProperty('rotation');
    expect(cleanDrawingItem(square({ rotation: 'up' }))).not.toHaveProperty('rotation');
    expect(cleanDrawingItem(square())).not.toHaveProperty('rotation'); // (one kept before there were turns: as it was)
    expect(cleanDrawingItem(pen({ rotation: 45 }))).not.toHaveProperty('rotation'); // (a stroke's points turn)
    expect(cleanDrawingItem(picture({ crop: { x: 0.25, y: 0.1, width: 0.5, height: 0.123456 } })).crop).toEqual({ x: 0.25, y: 0.1, width: 0.5, height: 0.1235 });
    expect(cleanDrawingItem(picture({ crop: { x: 0.8, y: -1, width: 0.9, height: 2 } })).crop).toEqual({ x: 0.8, y: 0, width: 0.2, height: 1 });
    expect(cleanDrawingItem(picture({ crop: { x: 0, y: 0, width: 1, height: 1 } }))).not.toHaveProperty('crop');
    expect(cleanDrawingItem(picture({ crop: { x: 0.1 } }))).not.toHaveProperty('crop');
    expect(cleanDrawingItem(square({ crop: { x: 0.1, y: 0, width: 0.5, height: 1 } }))).not.toHaveProperty('crop');
  });
});

describe('in small (the switcher’s Drawings)', () => {
  it('an SVG of all the objects fitted in, turned as they are, text made safe, pictures as their boxes', () => {
    const svg = drawingThumbnail([square({ rotation: 45 }), { ...cleanDrawingItem({ id: 'text0001', kind: 'text', x: 0, y: 0, width: 80, height: 20, text: '<b>&"x"', fontSize: 18 }), z: 2 }, cleanDrawingItem(picture({ z: 3 }))]);
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 100"')).toBe(true);
    expect(svg).toMatch(/<rect [^>]*transform="rotate\(45 /);
    expect(svg).toContain('&lt;b&gt;&amp;&quot;x&quot;');
    expect(svg).not.toContain('<b>');
    expect(svg).not.toContain('data:');
    expect(drawingThumbnail([])).toBe('');
  });

  it('never too long: strokes made simpler, then the bottom ones left out', () => {
    const wiggle = (i) => cleanDrawingItem(pen({ id: 'pen' + String(i).padStart(5, '0'), z: i, points: Array.from({ length: 400 }, (_, j) => (j % 2 ? 100 + 40 * Math.sin(j / 3 + i) : j * 2)) }));
    const svg = drawingThumbnail(Array.from({ length: 30 }, (_, i) => wiggle(i)));
    expect(svg.length).toBeLessThanOrEqual(6000);
    expect(svg.endsWith('</svg>')).toBe(true);
  });

  it('kept as a page is saved and gone with it; made (and kept) for a page drawn on before', async () => {
    await saveDrawing(URL, 'Docs', { put: [square()] });
    const key = drawingPageKey(URL);
    expect((await stored())[drawingThumbnailKey(key)]).toMatch(/^<svg.*<rect /);
    await chrome.storage.local.set({ [KEY.DRAWINGS]: { ...(await getDrawingIndex()), 'https://old.example/': { url: 'https://old.example/', title: '', t: 1, count: 1, bytes: 1, rev: 'a' } }, [drawingKey('https://old.example/')]: { items: [pen()], images: {} } });
    const thumbnails = await getDrawingThumbnails([key, 'https://old.example/', 'https://none.example/']);
    expect(Object.keys(thumbnails).sort()).toEqual([key, 'https://old.example/']);
    expect((await stored())[drawingThumbnailKey('https://old.example/')]).toBe(thumbnails['https://old.example/']);
    await saveDrawing(URL, 'Docs', { remove: ['rect0001'] });
    expect((await stored())[drawingThumbnailKey(key)]).toBeUndefined();
  });

  it('a picture: the part of it shown, turned and see-through as on the page; its small one put in its place', () => {
    const svg = drawingThumbnail([cleanDrawingItem(picture({ rotation: 30, opacity: 0.5, crop: { x: 0.5, y: 0, width: 0.5, height: 0.25 } }))]);
    expect(svg).toMatch(/<g transform="rotate\(30 [^"]+\)" opacity="0.5"><svg [^>]*viewBox="500 0 500 250" preserveAspectRatio="none"><rect data-picture="picture01" /);
    expect(thumbnailPictures(svg + svg)).toEqual(['picture01']);
    const shown = thumbnailWithPictures(svg, { picture01: PNG });
    expect(shown).toContain(`<image href="${PNG}" width="1000" height="1000" preserveAspectRatio="none"/></svg></g>`);
    expect(shown).not.toContain('data-picture');
    expect(thumbnailWithPictures(svg, {})).toBe(svg); // (none to show: a grey box)
    expect(thumbnailWithPictures(svg, { picture01: 'javascript:alert(1)' })).toBe(svg);
  });

  it('one kept before it showed pictures is made again (and kept)', async () => {
    await saveDrawing(URL, 'Docs', { put: [picture()], images: { picture01: PNG } });
    const key = drawingPageKey(URL), old = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 100"><rect fill="#94a3b8"/></svg>';
    await chrome.storage.local.set({ [drawingThumbnailKey(key)]: old });
    const svg = (await getDrawingThumbnails([key]))[key];
    expect(svg).toContain('data-picture="picture01"');
    expect((await stored())[drawingThumbnailKey(key)]).toBe(svg);
  });

  it('a page’s pictures in small: made once and kept while the page has the picture, never in a backup', async () => {
    const SMALL = 'data:image/webp;base64,UklGRg==';
    await saveDrawing(URL, 'Docs', { put: [picture(), picture({ id: 'image002', image: 'picture02' })], images: { picture01: PNG, picture02: PNG } });
    const key = drawingPageKey(URL);
    const make = vi.fn(async (data) => (data === PNG ? SMALL : null));
    expect(await getPicturePreviews(key, ['picture01', 'picture01', 'unknown01', '../x'], make)).toEqual({ picture01: SMALL });
    expect(make).toHaveBeenCalledTimes(1);
    expect((await stored())[drawingPreviewKey('picture01')]).toBe(SMALL);
    expect(await getPicturePreviews(key, ['picture01'], make)).toEqual({ picture01: SMALL });
    expect(make).toHaveBeenCalledTimes(1); // (kept)
    const failing = vi.fn(async () => { throw new Error('no canvas'); });
    expect(await getPicturePreviews(key, ['picture02'], failing)).toEqual({});
    expect((await stored())[drawingPreviewKey('picture02')]).toBeUndefined();
    expect(JSON.stringify(await getAllDrawings())).not.toContain(SMALL);
    await saveDrawing(URL, 'Docs', { remove: ['image001'] });
    expect((await stored())[drawingPreviewKey('picture01')]).toBeUndefined(); // (gone with its picture)
    await getPicturePreviews(key, ['picture02'], make);
    expect((await stored())[drawingPreviewKey('picture02')]).toBe(SMALL);
    await removeDrawing(URL);
    expect(Object.keys(await stored())).toEqual([KEY.DRAWINGS]);
  });
});

describe('saved by the page', () => {
  it('new objects go on the page (in their order), noted in the index; changed ones replace theirs; gone ones go', async () => {
    const first = await saveDrawing(URL, ' Docs ', { put: [square(), pen()] });
    expect(first).toMatchObject({ count: 2, images: [] });
    expect(first.rev).toMatch(/^[a-z0-9]+$/);
    const key = drawingPageKey(URL);
    expect(key).toBe(drawingPageKey('https://example.com/docs?b=2&a=1#other')); // (the page, wherever in it)
    const index = await getDrawingIndex();
    expect(index[key]).toMatchObject({ url: URL, title: 'Docs', count: 2, rev: first.rev });
    expect(index[key].bytes).toBeGreaterThan(100);
    expect((await getDrawing(URL)).items.map((item) => item.id)).toEqual(['pen00001', 'rect0001']);
    await saveDrawing(URL, 'Docs', { put: [square({ x: 5 })], remove: ['pen00001'] });
    const { items, hidden, rev } = await getDrawing(URL);
    expect(items).toEqual([expect.objectContaining({ id: 'rect0001', x: 5 })]);
    expect(hidden).toBe(false);
    expect(rev).not.toBe(first.rev);
    expect(drawingCounts(await getDrawingIndex())).toEqual({ [key]: 1 });
  });

  it('the last object gone: the page goes from the index and from storage', async () => {
    await saveDrawing(URL, 'Docs', { put: [pen()] });
    await saveDrawing(URL, 'Docs', { remove: ['pen00001'] });
    expect(await getDrawingIndex()).toEqual({});
    expect(Object.keys(await stored())).toEqual([KEY.DRAWINGS]);
  });

  it('an image is kept apart, once, while an object uses it; one neither kept nor given is left out', async () => {
    const answer = await saveDrawing(URL, 'Docs', { put: [picture(), picture({ id: 'image002' })], images: { picture01: PNG, unused01: PNG } });
    expect(answer.images).toEqual(['picture01']);
    expect((await stored())[drawingImageKey('picture01')]).toBe(PNG);
    expect((await stored())[drawingImageKey('unused01')]).toBeUndefined();
    expect((await getDrawing(URL)).images).toEqual({ picture01: PNG });
    await saveDrawing(URL, 'Docs', { remove: ['image001'] });
    expect((await stored())[drawingImageKey('picture01')]).toBe(PNG); // (the copy still uses it)
    await saveDrawing(URL, 'Docs', { remove: ['image002'], put: [pen()] });
    expect((await stored())[drawingImageKey('picture01')]).toBeUndefined();
    expect(await saveDrawing(URL, 'Docs', { put: [picture({ image: 'nothere1' })] })).toMatchObject({ count: 1, missing: ['nothere1'] });
    expect(await saveDrawing(URL, 'Docs', { put: [picture({ image: 'badimage' })], images: { badimage: 'data:text/html;base64,PHA+' } })).toMatchObject({ missing: ['badimage'] });
  });

  it('a page full of objects takes no more; one too big for its page changes nothing; an address that can’t have any, none', async () => {
    const many = Array.from({ length: LIMITS.DRAWING_ITEMS_PER_PAGE_MAX + 2 }, (_, i) => pen({ id: 'pen' + String(i).padStart(5, '0'), z: i }));
    expect(await saveDrawing(URL, 'Docs', { put: many })).toMatchObject({ count: LIMITS.DRAWING_ITEMS_PER_PAGE_MAX, full: true });
    const huge = 'data:image/webp;base64,' + 'A'.repeat(LIMITS.DRAWING_IMAGE_MAX - 30);
    const images = Object.fromEntries(Array.from({ length: 8 }, (_, i) => ['huge000' + i, huge]));
    const answer = await saveDrawing('https://big.example/', 'Big', { put: Object.keys(images).map((id, i) => picture({ id: 'imag000' + i, image: id })), images });
    expect(answer).toMatchObject({ tooBig: true, count: 0 });
    expect(await getDrawing('https://big.example/')).toMatchObject({ items: [] });
    expect(await saveDrawing('', '', { put: [pen()] })).toBeNull();
  });

  it('past the most pages kept, the one changed longest ago goes, with its images', async () => {
    const index = {};
    for (let i = 0; i < LIMITS.DRAWING_PAGES_MAX; i++) index['https://site.example/' + i] = { url: 'https://site.example/' + i, title: '', t: 1000 + i, count: 1, bytes: 10, rev: 'a' };
    await chrome.storage.local.set({ [KEY.DRAWINGS]: index, [drawingKey('https://site.example/0')]: { items: [picture()], images: { picture01: PNG.length } }, [drawingImageKey('picture01')]: PNG, [drawingPreviewKey('picture01')]: PNG });
    await saveDrawing(URL, 'Docs', { put: [pen()] });
    const now = await getDrawingIndex();
    expect(Object.keys(now)).toHaveLength(LIMITS.DRAWING_PAGES_MAX);
    expect(now['https://site.example/0']).toBeUndefined();
    expect(now[drawingPageKey(URL)]).toBeDefined();
    const left = await stored();
    expect(left[drawingKey('https://site.example/0')]).toBeUndefined();
    expect(left[drawingImageKey('picture01')]).toBeUndefined();
    expect(left[drawingPreviewKey('picture01')]).toBeUndefined();
  });

  it('put away and shown again; kept so as the page changes', async () => {
    expect(await setDrawingHidden(URL, true)).toBeNull(); // (no drawings)
    await saveDrawing(URL, 'Docs', { put: [pen()] });
    expect(await setDrawingHidden(URL, true)).toBe(true);
    await saveDrawing(URL, 'Docs', { put: [square()] });
    expect((await getDrawing(URL)).hidden).toBe(true);
    expect(await setDrawingHidden(URL, false)).toBe(false);
    expect((await getDrawingIndex())[drawingPageKey(URL)].hidden).toBeUndefined();
  });

  it('deleted (the switcher’s Drawings): all of the page’s, to put back as they were', async () => {
    await saveDrawing(URL, 'Docs', { put: [pen(), picture({ rotation: 30, crop: { x: 0.5, y: 0, width: 0.5, height: 1 } })], images: { picture01: PNG } });
    await setDrawingHidden(URL, true);
    const removed = await removeDrawing(URL);
    expect(removed).toEqual({ url: URL, title: 'Docs', t: expect.any(Number), hidden: true, items: expect.any(Array), images: { picture01: PNG } });
    expect(Object.keys(await stored())).toEqual([KEY.DRAWINGS]);
    expect(await removeDrawing(URL)).toBeNull();
    await mergeDrawings([removed]);
    const back = await getDrawing(URL);
    expect(back).toMatchObject({ hidden: true, images: { picture01: PNG } });
    expect((await getDrawingIndex())[drawingPageKey(URL)].t).toBe(removed.t); // (when it last changed, as it was)
    expect(back.items).toEqual(removed.items.map((item) => expect.objectContaining({ id: item.id, z: item.z })));
    expect(back.items[1]).toMatchObject({ rotation: 30, crop: { x: 0.5, y: 0, width: 0.5, height: 1 } });
  });

  it('two saves at once: one after the other, neither lost', async () => {
    await Promise.all([saveDrawing(URL, 'Docs', { put: [pen()] }), saveDrawing(URL, 'Docs', { put: [square()] })]);
    expect((await getDrawing(URL)).items).toHaveLength(2);
  });
});

describe('backup and restore', () => {
  it('every page with its objects and images; a restore adds what isn’t there, above it, and leaves what is', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(5000);
    await saveDrawing(URL, 'Docs', { put: [pen(), picture()], images: { picture01: PNG } });
    await setDrawingHidden(URL, true);
    const backup = await getAllDrawings();
    expect(backup).toEqual([{ url: URL, title: 'Docs', t: 5000, hidden: true, items: expect.any(Array), images: { picture01: PNG } }]);
    await chrome.storage.local.clear();
    await saveDrawing(URL, 'Docs', { put: [pen({ stroke: '#0000ff' }), square({ z: 7 })] });
    const report = await mergeDrawings([...backup, { url: 'https://other.example/', title: 'Other', items: [square(), { id: 'bad' }], images: {} }, { nothing: true }]);
    expect(report).toEqual({ added: 2, updated: 0, skipped: 3 });
    const { items, images } = await getDrawing(URL);
    expect(items.map((item) => item.id)).toEqual(['pen00001', 'rect0001', 'image001']);
    expect(items[0].stroke).toBe('#0000ff'); // (the one here stays as it is)
    expect(items[2].z).toBeGreaterThan(7);
    expect(images).toEqual({ picture01: PNG });
    expect((await getDrawing('https://other.example/')).items).toHaveLength(1);
    expect(await mergeDrawings(backup)).toEqual({ added: 0, updated: 0, skipped: 2 });
    vi.useRealTimers();
  });

  it('a page restored that was hidden comes back hidden; an image missing from the backup leaves its object out', async () => {
    const report = await mergeDrawings([{ url: URL, title: 'Docs', hidden: true, items: [pen(), picture()], images: {} }]);
    expect(report).toEqual({ added: 1, updated: 0, skipped: 1 });
    expect((await getDrawing(URL)).hidden).toBe(true);
  });
});
