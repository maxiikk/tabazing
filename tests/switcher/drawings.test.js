// The Drawings dialog (the menu, after Sticky notes; the palette; a tab card's mark): every page drawn on, newest first,
// each as a small picture of its drawings, found by title or address, shown on its page, deleted with Undo. Tab cards of
// pages with drawings show how many objects.
import { it, expect, vi, afterEach } from 'vitest';
import { waitFor, tick, key } from '../helpers/switcher.js';
import { boot, byTestId, allByTestId, cardOf, toastText, toastButton } from '../helpers/quiet-boot.js';
import { translate } from '../../utils/translations.js';
import { KEY, MESSAGE } from '../../utils/constants.js';
import { drawingPageKey, drawingKey, drawingThumbnailKey, drawingImageKey, drawingPreviewKey, getDrawingIndex, getDrawing } from '../../utils/drawings.js';

afterEach(() => vi.unstubAllGlobals());

const ARTICLE = 'https://a.example/article';
const RECIPE = 'https://b.example/recipe';
const box = (id, more = {}) => ({ id, kind: 'rect', x: 10, y: 20, width: 100, height: 60, stroke: '#ef4444', strokeWidth: 3, opacity: 1, z: 0, ...more });
const INDEX = {
  [drawingPageKey(ARTICLE)]: { url: ARTICLE, title: 'Article', t: 3000, count: 2, bytes: 200, rev: 'a' },
  [drawingPageKey(RECIPE)]: { url: RECIPE, title: 'Recipe', t: 1000, count: 1, bytes: 100, rev: 'b', hidden: true },
};
const STORED = {
  [KEY.DRAWINGS]: INDEX,
  [drawingKey(drawingPageKey(ARTICLE))]: { items: [box('article01'), box('article02', { rotation: 30, z: 1 })], images: {} },
  [drawingKey(drawingPageKey(RECIPE))]: { items: [box('recipe001', { kind: 'ellipse' })], images: {} },
};
const tabs = [{ title: 'Article', url: ARTICLE }, { title: 'Other', url: 'https://c.example/' }, { title: 'Recipe', url: RECIPE + '#method' }];
const seeded = () => boot({ tabs, beforeImport: () => chrome.storage.local.set(structuredClone(STORED)) });
const titles = () => allByTestId('drawings-item-title').map((title) => title.textContent);
const selected = () => allByTestId('drawings-item').find((row) => row.getAttribute('aria-selected') === 'true');
async function open(switcher) {
  byTestId('drawings-button').click();
  await waitFor(() => switcher.drawingsOpen() && byTestId('drawings-list'));
}
async function find(text) {
  const field = byTestId('drawings-search');
  field.value = text;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  await tick(130);
}
// IntersectionObserver as a stand-in: show() brings the thumbnails watched (those `which` picks) into sight.
function watching() {
  const observers = [];
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback, options) { Object.assign(this, { callback, options, targets: new Set() }); observers.push(this); }
    observe(target) { this.targets.add(target); }
    unobserve(target) { this.targets.delete(target); }
    disconnect() { this.targets.clear(); }
    takeRecords() { return []; }
  });
  return {
    watched: () => observers.flatMap((observer) => [...observer.targets]),
    show(which = () => true) {
      for (const observer of observers) {
        const records = [...observer.targets].filter(which).map((target) => ({ isIntersecting: true, target }));
        if (records.length) observer.callback(records, observer);
      }
    },
  };
}
const shownSvg = (image) => decodeURIComponent(image.getAttribute('src').replace('data:image/svg+xml;charset=utf-8,', ''));

it('the menu’s Drawings, after Sticky notes: the pages drawn on, newest first, each with its drawings in small', async () => {
  const sight = watching();
  const switcher = await seeded();
  expect(byTestId('sticky-notes-button-item').nextElementSibling).toBe(byTestId('drawings-button-item'));
  expect(byTestId('drawings-button-label').textContent).toBe(translate('drawingsTitle'));
  await open(switcher);
  expect(byTestId('drawings-count').textContent).toBe('2');
  expect(titles()).toEqual(['Article', 'Recipe']);
  expect(allByTestId('drawings-item-count').map((count) => count.textContent)).toEqual([translate('drawingsCount', { count: 2 }), translate('drawingsCount', { count: 1 })]);
  expect(allByTestId('drawings-item-hidden').map((hidden) => hidden.textContent)).toEqual([translate('drawingsHiddenThere')]); // (only Recipe's are put away)
  expect(byTestId('drawings-item-meta').textContent).toContain(' · ');
  const images = allByTestId('drawings-item-thumbnail');
  expect(images).toHaveLength(2);
  expect(images.every((image) => !image.hasAttribute('src'))).toBe(true); // (drawn as they come into sight)
  sight.show((target) => target === allByTestId('drawings-item-picture')[0]);
  await waitFor(() => images[0].hasAttribute('src'));
  expect(images[1].hasAttribute('src')).toBe(false);
  sight.show();
  await waitFor(() => images[1].hasAttribute('src'));
  expect(shownSvg(images[0])).toMatch(/^<svg .*<rect [^>]*transform="rotate\(30 /);
  expect(shownSvg(images[1])).toContain('<ellipse ');
  expect(sight.watched()).toEqual([]);
  await find('recipe'); // (drawn before: at once)
  expect(shownSvg(byTestId('drawings-item-thumbnail'))).toContain('<ellipse ');
  const kept = await chrome.storage.local.get([drawingThumbnailKey(drawingPageKey(ARTICLE)), drawingThumbnailKey(drawingPageKey(RECIPE))]);
  expect(Object.keys(kept)).toHaveLength(2); // (made for pages drawn on before they were kept, and kept)
  expect(selected()).toBe(allByTestId('drawings-item')[0]);
});

it('a page’s pictures show in its thumbnail as they are on the page (the part shown, turned, see-through), in small', async () => {
  const PICTURE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const SMALL = 'data:image/webp;base64,UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==';
  const photo = { id: 'image001', kind: 'image', x: 0, y: 0, width: 200, height: 100, image: 'picture01', rotation: 30, opacity: 0.5, crop: { x: 0.5, y: 0, width: 0.5, height: 1 }, z: 0 };
  const sight = watching();
  const switcher = await boot({
    tabs,
    beforeImport: () => chrome.storage.local.set({
      [KEY.DRAWINGS]: { [drawingPageKey(ARTICLE)]: INDEX[drawingPageKey(ARTICLE)] },
      [drawingKey(drawingPageKey(ARTICLE))]: { items: [photo], images: { picture01: PICTURE.length } },
      [drawingImageKey('picture01')]: PICTURE,
      [drawingPreviewKey('picture01')]: SMALL, // (its small one, made before)
    }),
  });
  await open(switcher);
  const image = byTestId('drawings-item-thumbnail');
  sight.show();
  await waitFor(() => image.hasAttribute('src'));
  const svg = shownSvg(image);
  expect(svg).toMatch(/<g transform="rotate\(30 [^"]+\)" opacity="0.5"><svg [^>]*viewBox="500 0 500 1000" preserveAspectRatio="none">/);
  expect(svg).toContain(`<image href="${SMALL}" `);
  expect(svg).not.toContain(PICTURE); // (never the picture itself)
});

it('a picture with no small one yet that can’t be made in small stays a grey box', async () => {
  const PICTURE = 'data:image/png;base64,iVBORw0KGgo=';
  vi.stubGlobal('createImageBitmap', () => Promise.reject(new Error('not a picture')));
  const sight = watching();
  const switcher = await boot({
    tabs,
    beforeImport: () => chrome.storage.local.set({
      [KEY.DRAWINGS]: { [drawingPageKey(ARTICLE)]: INDEX[drawingPageKey(ARTICLE)] },
      [drawingKey(drawingPageKey(ARTICLE))]: { items: [{ id: 'image001', kind: 'image', x: 0, y: 0, width: 200, height: 100, image: 'picture02', z: 0 }], images: { picture02: PICTURE.length } },
      [drawingImageKey('picture02')]: PICTURE,
    }),
  });
  await open(switcher);
  const image = byTestId('drawings-item-thumbnail');
  sight.show();
  await waitFor(() => image.hasAttribute('src'));
  expect(shownSvg(image)).toContain('<rect data-picture="picture02" ');
  expect(await chrome.storage.local.get(drawingPreviewKey('picture02'))).toEqual({});
});

it('the box finds pages by title or address', async () => {
  const switcher = await seeded();
  await open(switcher);
  await find('b.example');
  expect(titles()).toEqual(['Recipe']);
  await find('nothing like it');
  expect(titles()).toEqual([]);
  expect(byTestId('drawings-empty').hidden).toBe(false);
  expect(byTestId('drawings-empty').textContent).toBe(translate('drawingsNoMatch'));
});

it('with no pages drawn on, it says so', async () => {
  const switcher = await boot({ tabs });
  await open(switcher);
  expect(byTestId('drawings-empty').textContent).toBe(translate('drawingsEmpty'));
  expect(byTestId('drawings-count').textContent).toBe('0');
});

it('a click on a page (or its open button) shows it', async () => {
  const switcher = await seeded();
  await open(switcher);
  allByTestId('drawings-item')[1].click();
  await tick(5);
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: MESSAGE.DRAW, action: 'open', url: RECIPE });
  const other = await seeded();
  await open(other);
  byTestId('drawings-item-open', allByTestId('drawings-item')[0]).click();
  await tick(5);
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: MESSAGE.DRAW, action: 'open', url: ARTICLE });
});

it('the keys: ↓ ↑ choose, Del deletes the page’s drawings, Ctrl+Z puts them back, Enter shows the page', async () => {
  const switcher = await seeded();
  await open(switcher);
  key('ArrowDown');
  expect(selected()).toBe(allByTestId('drawings-item')[1]);
  key('Delete');
  await waitFor(() => titles().length === 1);
  expect(Object.keys(await getDrawingIndex())).toEqual([drawingPageKey(ARTICLE)]);
  expect((await chrome.storage.local.get(drawingKey(drawingPageKey(RECIPE))))[drawingKey(drawingPageKey(RECIPE))]).toBeUndefined();
  expect(toastText()).toBe(translate('drawingsDeleted'));
  key('z', { ctrlKey: true });
  await waitFor(() => titles().length === 2);
  expect(await getDrawing(RECIPE)).toMatchObject({ hidden: true, items: [expect.objectContaining({ id: 'recipe001', kind: 'ellipse' })] });
  expect(titles()).toEqual(['Article', 'Recipe']); // (back in its place: when it last changed, as it was)
  key('End');
  expect(selected()).toBe(allByTestId('drawings-item')[1]);
  key('Home');
  key('Enter');
  await tick(5);
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: MESSAGE.DRAW, action: 'open', url: ARTICLE });
});

it('Esc empties the box, then closes', async () => {
  const switcher = await seeded();
  await open(switcher);
  await find('recipe');
  key('Escape');
  expect(byTestId('drawings-search').value).toBe('');
  expect(titles()).toHaveLength(2);
  key('Escape');
  expect(switcher.drawingsOpen()).toBe(false);
});

it('delete with its bin, with Undo; a page drawn on elsewhere shows at once', async () => {
  const switcher = await seeded();
  await open(switcher);
  byTestId('drawings-item-delete', allByTestId('drawings-item')[0]).click();
  await waitFor(() => titles().length === 1);
  toastButton().click();
  await waitFor(() => titles().length === 2);
  const index = await getDrawingIndex();
  index[drawingPageKey(RECIPE)] = { ...index[drawingPageKey(RECIPE)], title: 'Recipe, better', t: Date.now() + 1000 };
  await chrome.storage.local.set({ [KEY.DRAWINGS]: index });
  await waitFor(() => titles()[0] === 'Recipe, better');
});

it('a tab card of a page with drawings shows how many objects; its click opens the dialog on that page', async () => {
  const switcher = await seeded();
  expect(byTestId('card-drawings', cardOf('Other'))).toBe(null);
  expect(byTestId('card-drawings-count', cardOf('Article')).textContent).toBe('2');
  const mark = byTestId('card-drawings', cardOf('Recipe')); // (its drawings are for the page without its #)
  expect(mark.getAttribute('aria-label')).toBe(translate('cardDrawings', { count: 1 }));
  mark.click();
  await waitFor(() => switcher.drawingsOpen() && byTestId('drawings-list'));
  expect(selected()).toBe(allByTestId('drawings-item')[1]);
});

it('the palette opens it', async () => {
  const switcher = await seeded();
  const action = switcher.PALETTE_ACTIONS.find((entry) => entry.id === 'open-drawings');
  expect(action.title()).toBe(translate('paletteOpenDrawings'));
  await action.run();
  expect(switcher.drawingsOpen()).toBe(true);
});

it('the cards’ marks follow drawings made or removed while the switcher is open', async () => {
  await seeded();
  const index = await getDrawingIndex();
  index[drawingPageKey(ARTICLE)] = { ...index[drawingPageKey(ARTICLE)], count: 5, rev: 'c' };
  index[drawingPageKey('https://c.example/')] = { url: 'https://c.example/', title: 'Other', t: 4000, count: 1, bytes: 50, rev: 'd' };
  delete index[drawingPageKey(RECIPE)];
  await chrome.storage.local.set({ [KEY.DRAWINGS]: index });
  await waitFor(() => byTestId('card-drawings-count', cardOf('Article')).textContent === '5');
  expect(byTestId('card-drawings-count', cardOf('Other')).textContent).toBe('1');
  expect(byTestId('card-drawings', cardOf('Recipe'))).toBe(null);
});
