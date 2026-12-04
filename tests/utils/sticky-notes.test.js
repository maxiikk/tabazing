// utils/sticky-notes.js: sticky notes kept by page, and where one goes back to as the page changes (its anchor, else its
// place on the page across a wider or narrower window, and always on the page).
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { KEY, LIMITS } from '../../utils/constants.js';
import {
  STICKY_COLORS, stickyPlacement, stickyKey, cleanStickyNote, getStickyNotes, addStickyNote, editStickyNote, removeStickyNotes,
  restoreStickyNotes, mergeStickyNotes, setStickyHidden, stickyCounts,
} from '../../utils/sticky-notes.js';
import { pageAnchors } from '../../utils/page-anchors.js';

const URL = 'https://example.com/docs?b=2&a=1#intro';
const placement = stickyPlacement(false, pageAnchors());
const { SIZES } = placement;

beforeEach(() => { document.body.innerHTML = ''; });

describe('kept by page', () => {
  it('a new note is kept under the page’s normalized address, with its title, in the first colour', async () => {
    const note = await addStickyNote(URL, '  The  docs ', { text: 'Fix the header', x: 40, y: 120, viewportWidth: 1280 });
    expect(note).toMatchObject({ text: 'Fix the header', color: STICKY_COLORS[0], x: 40, y: 120, width: SIZES.width, height: SIZES.height, collapsed: false, anchor: null });
    expect(note.id).toMatch(/^[a-z0-9]{6,24}$/);
    const pages = await getStickyNotes();
    expect(Object.keys(pages)).toEqual([stickyKey(URL)]);
    expect(pages[stickyKey(URL)]).toMatchObject({ url: URL, title: 'The docs', items: [note] });
    expect(stickyKey('https://example.com/docs?b=2&a=1#other')).toBe(stickyKey(URL)); // (the same page, whatever its fragment)
  });

  it('an address that can have none keeps nothing', async () => {
    expect(stickyKey('')).toBe('');
    expect(await addStickyNote('', 'x', { text: 'a' })).toBe(null);
    expect(await getStickyNotes()).toEqual({});
  });

  it('cleanStickyNote: no id is nothing; unknown colours, sizes out of bounds and long text are mended', () => {
    expect(cleanStickyNote({ text: 'a' })).toBe(null);
    expect(cleanStickyNote({ id: 'x', text: 'a' })).toBe(null);
    const clean = cleanStickyNote({
      id: 'abcdef12', text: 'x'.repeat(LIMITS.STICKY_TEXT_MAX + 3), color: 'magenta', x: -50, y: 'top', width: 5, height: 99999,
      anchor: { selector: '#main', x: 1.234, y: 2, width: 0, height: 10 }, collapsed: 'yes', extra: 1,
    });
    expect(clean).toMatchObject({ color: 'yellow', x: 0, y: 0, width: SIZES.minimumWidth, height: SIZES.maximumHeight, anchor: null, collapsed: false });
    expect(clean.text).toHaveLength(LIMITS.STICKY_TEXT_MAX);
    expect(clean).not.toHaveProperty('extra');
    expect(cleanStickyNote({ id: 'abcdef12', anchor: { selector: '#main', x: 1.234, y: 2, width: 300, height: 40, text: 't'.repeat(80) } }).anchor)
      .toEqual({ selector: '#main', x: 1.2, y: 2, width: 300, height: 40, text: 't'.repeat(48) });
  });

  it('a change keeps only what may change; its edit time moves only when its text did', async () => {
    const note = await addStickyNote(URL, 'Docs', { text: 'one' });
    const later = vi.spyOn(Date, 'now').mockReturnValue(note.t + 5000);
    const moved = await editStickyNote(URL, note.id, { x: 300, color: 'blue', id: 'otherid1', t: 1 });
    expect(moved).toMatchObject({ id: note.id, x: 300, color: 'blue', t: note.t, edited: note.edited });
    const written = await editStickyNote(URL, note.id, { text: 'two' });
    expect(written.edited).toBe(note.t + 5000);
    later.mockRestore();
    expect(await editStickyNote(URL, 'missing1', { text: 'x' })).toBe(null);
    expect((await getStickyNotes())[stickyKey(URL)].items).toEqual([written]);
  });

  it('resized by hand or not (one kept before that was known: when not as tall as a new one); its place in the pile', async () => {
    expect(cleanStickyNote({ id: 'abcdef12' })).toMatchObject({ sized: false, z: 0 });
    expect(cleanStickyNote({ id: 'abcdef12', height: SIZES.height + 40 }).sized).toBe(true);
    expect(cleanStickyNote({ id: 'abcdef12', height: SIZES.height + 40, sized: false, z: -4 })).toMatchObject({ sized: false, z: 0 });
    const first = await addStickyNote(URL, 'Docs', { text: 'one', z: 40 });
    const second = await addStickyNote(URL, 'Docs', { text: 'two' });
    expect([first.z, second.z]).toEqual([0, 1]);
    expect(await editStickyNote(URL, first.id, { z: 2, sized: true, height: 300 })).toMatchObject({ z: 2, sized: true, height: 300 });
  });

  it('a page’s notes put away stay so until shown again or a note is added there; counted by page', async () => {
    expect(await setStickyHidden(URL, true)).toBe(null);
    await addStickyNote(URL, 'Docs', { text: 'one' });
    await addStickyNote('https://other.example/', 'Other', { text: 'a' });
    await addStickyNote('https://other.example/', 'Other', { text: 'b' });
    expect(await setStickyHidden(URL, true)).toBe(true);
    expect((await getStickyNotes())[stickyKey(URL)].hidden).toBe(true);
    expect(await setStickyHidden(URL, false)).toBe(false);
    expect((await getStickyNotes())[stickyKey(URL)]).not.toHaveProperty('hidden');
    await setStickyHidden(URL, true);
    await addStickyNote(URL, 'Docs', { text: 'two' });
    expect((await getStickyNotes())[stickyKey(URL)]).not.toHaveProperty('hidden');
    expect(stickyCounts(await getStickyNotes())).toEqual({ [stickyKey(URL)]: 2, [stickyKey('https://other.example/')]: 2 });
  });

  it('removed notes come back as they were with Undo, and a page with none left is gone', async () => {
    const first = await addStickyNote(URL, 'Docs', { text: 'one' });
    const second = await addStickyNote(URL, 'Docs', { text: 'two', color: 'pink' });
    const removed = await removeStickyNotes(URL, [first.id, second.id]);
    expect(removed).toEqual([first, second]);
    expect(await getStickyNotes()).toEqual({});
    expect(await restoreStickyNotes(URL, 'Docs', removed)).toBe(2);
    expect(await restoreStickyNotes(URL, 'Docs', removed)).toBe(0); // (already there)
    expect((await getStickyNotes())[stickyKey(URL)].items).toEqual([first, second]);
  });

  it('a page holds at most STICKY_NOTES_PER_PAGE_MAX notes', async () => {
    const many = Array.from({ length: LIMITS.STICKY_NOTES_PER_PAGE_MAX }, (_, i) => ({ id: 'note' + String(i).padStart(4, '0'), text: String(i) }));
    await chrome.storage.local.set({ [KEY.STICKY_NOTES]: { [stickyKey(URL)]: { url: URL, title: 'Docs', t: 1, items: many } } });
    expect(await addStickyNote(URL, 'Docs', { text: 'one more' })).toBe(null);
    expect((await getStickyNotes())[stickyKey(URL)].items).toHaveLength(LIMITS.STICKY_NOTES_PER_PAGE_MAX);
  });

  it('only the STICKY_PAGES_MAX pages changed last are kept', async () => {
    const stored = {};
    for (let i = 0; i < LIMITS.STICKY_PAGES_MAX; i++) stored[`https://example.com/${i}`] = { url: `https://example.com/${i}`, title: '', t: 1000 + i, items: [{ id: 'abcdef12', text: 'x', t: 1000 + i }] };
    await chrome.storage.local.set({ [KEY.STICKY_NOTES]: stored });
    await addStickyNote('https://example.org/new', 'New', { text: 'new' });
    const pages = await getStickyNotes();
    expect(Object.keys(pages)).toHaveLength(LIMITS.STICKY_PAGES_MAX);
    expect(pages['https://example.com/0']).toBeUndefined();
    expect(pages[stickyKey('https://example.org/new')]).toBeDefined();
  });

  it('a restore adds the notes not here, updates the ones that differ and skips the rest', async () => {
    const note = await addStickyNote(URL, 'Docs', { text: 'one' });
    const result = await mergeStickyNotes([
      { url: URL, title: 'Docs', items: [note, { ...note, id: 'other123', text: 'new' }] },
      { url: 'https://example.org/', title: 'Org', items: [{ id: 'orgnote1', text: 'org', t: Date.now() + 1e9 }, { text: 'no id' }] },
      { title: 'no address', items: [{ id: 'abcdefgh' }] },
    ]);
    expect(result).toEqual({ added: 2, updated: 0, skipped: 3 });
    expect(await mergeStickyNotes([{ url: URL, items: [{ ...note, text: 'changed' }] }])).toEqual({ added: 0, updated: 1, skipped: 0 });
    const pages = await getStickyNotes();
    expect(pages[stickyKey(URL)].items.map((x) => x.text)).toEqual(['changed', 'new']);
    expect(pages[stickyKey('https://example.org/')].items[0].t).toBeLessThanOrEqual(Date.now()); // (no time in the future)
  });
});

describe('where a note goes back to', () => {
  const note = (over = {}) => ({ x: 100, y: 200, width: 248, height: 188, viewportWidth: 1200, anchor: null, collapsed: false, ...over });
  const anchor = { selector: '#main', x: 30, y: 40, width: 600, height: 400, text: 'Getting started with the API' };
  const found = (over = {}) => ({ left: 300, top: 500, width: 600, height: 400, text: 'Getting started with the API', ...over });

  it('follows its anchor as the page moves it, as far into it as it was', () => {
    expect(placement.place(note({ anchor }), { width: 1200, height: 5000, anchor: found() })).toEqual({ x: 330, y: 540, via: 'anchor' });
  });

  it('goes as far into a narrower or wider anchor in proportion, and no lower than its end', () => {
    const at = placement.place(note({ anchor: { ...anchor, x: 300, y: 900 } }), { width: 1200, height: 5000, anchor: found({ width: 300 }) });
    expect(at).toEqual({ x: 450, y: 900, via: 'anchor' });
  });

  it('an anchor that now says something else is not followed: the note keeps its place on the page', () => {
    expect(placement.place(note({ anchor }), { width: 1200, height: 5000, anchor: found({ text: 'Something else entirely' }) })).toEqual({ x: 100, y: 200, via: 'page' });
    expect(placement.place(note({ anchor }), { width: 1200, height: 5000, anchor: null }).via).toBe('page');
  });

  it('across a window of another width: near the left stays, near the right keeps its distance from it, the middle scales', () => {
    const page = { width: 800, height: 5000, anchor: null };
    expect(placement.place(note({ x: 40 }), page).x).toBe(40);
    expect(placement.place(note({ x: 900 }), page).x).toBe(500);
    expect(placement.place(note({ x: 476 }), page).x).toBe(276); // (its middle, 600 of 1200, goes to 400 of 800)
    expect(placement.place(note({ x: 40, viewportWidth: 0 }), page).x).toBe(40);
  });

  it('is always on the page: never past its right side or its end', () => {
    expect(placement.place(note({ x: 5000, y: 9000, viewportWidth: 0 }), { width: 1000, height: 1200, anchor: null })).toEqual({ x: 752, y: 1012, via: 'page' });
    expect(placement.place(note({ x: 5000, y: 9000, viewportWidth: 0 }), { width: 100, height: 50, anchor: null })).toEqual({ x: 0, y: 0, via: 'page' });
  });

  it('a folded note is a bubble, and an open one is never wider than the window', () => {
    expect(placement.sizeOf(note({ collapsed: true }), 1000)).toEqual({ width: SIZES.bubble, height: SIZES.bubble });
    expect(placement.place(note({ collapsed: true, x: 5000, viewportWidth: 0 }), { width: 1000, height: 1000, anchor: null }).x).toBe(1000 - SIZES.bubble);
    expect(placement.sizeOf(note({ width: 640 }), 400).width).toBe(400 - 2 * SIZES.margin);
  });
});

describe('finding the element again', () => {
  it('by its own steady id, else from the nearest one, else from <body> by its place among its kind', () => {
    document.body.innerHTML = '<main id="content"><p>a</p><p>b</p><section><div>x</div></section></main><div><p>c</p><p>d</p></div>';
    const [first, second] = document.querySelectorAll('#content > p');
    expect(placement.selectorFor(document.getElementById('content'))).toBe('#content');
    expect(placement.selectorFor(second)).toBe('#content > p:nth-of-type(2)');
    expect(placement.selectorFor(document.querySelector('section div'))).toBe('#content > section > div');
    const outside = document.querySelectorAll('body > div p')[1];
    expect(placement.selectorFor(outside)).toBe('body > div > p:nth-of-type(2)');
    expect(document.querySelector(placement.selectorFor(first))).toBe(first);
  });

  it('never by an id made up anew on every load, or one the page has twice', () => {
    document.body.innerHTML = '<div id=":r3:"><p id="ember1234">a</p></div><span id="twice"></span><span id="twice"></span>';
    expect(placement.selectorFor(document.querySelector('p'))).toBe('body > div > p');
    expect(placement.selectorFor(document.querySelector('span'))).toBe('body > span:nth-of-type(1)');
    expect(placement.selectorFor(document.body)).toBe('');
  });

  it('the anchor at a point is the nearest box of some size around it that scrolls with the page, past the notes', () => {
    document.body.innerHTML = '<div id="notes"><b>note</b></div><nav id="bar" style="position:fixed">menu</nav><article id="post"><p>Some <em>words</em></p></article>';
    const skip = document.getElementById('notes');
    const box = (width, height) => () => ({ left: 0, top: 0, right: width, bottom: height, width, height, x: 0, y: 0 });
    document.querySelector('em').getBoundingClientRect = box(40, 16);
    document.querySelector('p').getBoundingClientRect = box(600, 48);
    const at = vi.fn(() => [skip.firstChild, document.querySelector('em'), document.querySelector('p'), document.body]);
    document.elementsFromPoint = at;
    expect(placement.anchorAt(10, 10, skip)).toBe(document.querySelector('p'));
    document.elementsFromPoint = () => [document.getElementById('bar'), document.body];
    expect(placement.anchorAt(10, 10, skip)).toBe(null);
    delete document.elementsFromPoint;
  });

  it('describes it by where the note is in it and the start of its text', () => {
    document.body.innerHTML = '<article id="post"><h2>Getting   started</h2><p>with the API and a great deal more text after it</p></article>';
    const element = document.getElementById('post');
    expect(placement.describe(element, { left: 100, top: 50, width: 600, height: 300 }, 130.04, 90)).toEqual({
      selector: '#post', x: 30, y: 40, width: 600, height: 300, text: 'Getting started with the API and a great deal mo',
    });
    expect(placement.sameText('Getting started with', 'Getting  started with something else')).toBe(true);
    expect(placement.sameText('Getting started with', 'Another heading')).toBe(false);
  });
});
