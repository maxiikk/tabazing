// sticky-notes.js (a page's sticky notes), a classic script: its source runs in the jsdom window after stickyPlacement(), as
// the background injects them. jsdom lays nothing out and has no elementsFromPoint: the page is given a height, and no
// element is found under a note (it is kept where it is on the page, without an anchor).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MESSAGE, LIMITS } from '../utils/constants.js';
import { stickyPlacement, STICKY_COLORS } from '../utils/sticky-notes.js';

const SOURCE = readFileSync(resolve(process.cwd(), 'sticky-notes.js'), 'utf8');
const TEXTS = {
  note: 'Sticky note', placeholder: 'Write a note…', move: 'Move', resize: 'Resize', color: 'Note colour', colors: Object.fromEntries(STICKY_COLORS.map((color) => [color, color])),
  collapse: 'Fold', expand: 'Open', remove: 'Delete', removed: 'Note deleted', undo: 'Undo', full: 'Full',
};
const note = (more) => ({ id: 'note0001', text: 'Remember the footer', color: 'yellow', x: 100, y: 300, width: 240, height: 180, viewportWidth: 1024, anchor: null, collapsed: false, t: 1, edited: 1, ...more });

let state; // what the background answers to 'state'
let root; // the notes' closed shadow root
const sent = () => chrome.runtime.sendMessage.mock.calls.map(([message]) => message);
const actions = () => sent().map((message) => message.action);
const find = (testid, within = root) => within.querySelector(`[data-testid="${testid}"]`);
const findAll = (testid) => [...root.querySelectorAll(`[data-testid="${testid}"]`)];
const settle = async (milliseconds = 0) => { await vi.advanceTimersByTimeAsync(milliseconds); };
const keyDown = (target, key, more = {}) => target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, composed: true, cancelable: true, ...more }));
const click = async (element) => { element.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, button: 0 })); await settle(); };
async function load() {
  const attach = Element.prototype.attachShadow;
  const spy = vi.spyOn(Element.prototype, 'attachShadow').mockImplementation(function (options) { root = attach.call(this, options); return root; });
  stickyPlacement(true);
  try { new Function(SOURCE)(); } finally { spy.mockRestore(); }
  await settle();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => setTimeout(() => callback(performance.now()), 16));
  document.body.innerHTML = '<main><p>Some page</p></main>';
  Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, get: () => 3000 });
  document.elementsFromPoint = () => [];
  state = { items: [], texts: TEXTS, dir: 'ltr', lang: 'en' };
  chrome.runtime.sendMessage.mockImplementation(async (message) => {
    if (message.action === 'state') return structuredClone(state);
    if (message.action === 'add') return { item: message.item };
    if (message.action === 'remove') return { removed: state.items.filter((x) => message.ids.includes(x.id)) };
    if (message.action === 'restore') return { count: message.items.length };
    return {};
  });
});
afterEach(() => {
  if (window.__tabazingStickyNotes) window.__tabazingStickyNotes.stop();
  delete window.__tabazingStickyPlacement;
  delete document.documentElement.scrollHeight;
  delete document.elementsFromPoint;
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('sends the message type the background listens for, and keeps its copies of the limits', () => {
  expect(SOURCE).toContain(`const STICKY = '${MESSAGE.STICKY_NOTES}';`);
  expect(SOURCE).toContain(`const NOTES_MAX = ${LIMITS.STICKY_NOTES_PER_PAGE_MAX};`);
  expect(SOURCE).toContain(`textarea.maxLength = ${LIMITS.STICKY_TEXT_MAX};`);
});

describe('restored', () => {
  it('shows the page’s notes where they were, in their colour and folded or not; a second copy does nothing', async () => {
    state.items = [note(), note({ id: 'note0002', text: 'Second', color: 'blue', collapsed: true, x: 500, y: 40 })];
    await load();
    expect(actions()).toEqual(['state']);
    expect(document.querySelectorAll('windowful-sticky-notes')).toHaveLength(1);
    const [first, second] = findAll('sticky-note');
    expect(find('sticky-note-text', first).value).toBe('Remember the footer');
    expect(first.style.translate).toBe('100px 300px');
    expect(first.classList.contains('folded')).toBe(false);
    expect(second.classList.contains('folded')).toBe(true);
    expect(find('sticky-note-bubble', second).getAttribute('aria-label')).toBe('Open: Second');
    expect(find('sticky-note-color', second).getAttribute('aria-checked')).toBe('false');
    expect(second.querySelector('[data-testid="sticky-note-color"][aria-checked="true"]').dataset.color).toBe('blue');
    new Function(SOURCE)();
    expect(findAll('sticky-note')).toHaveLength(2);
    expect(actions()).toEqual(['state']);
  });

  it('never wider than the window, nor past the page’s end', async () => {
    state.items = [note({ x: 5000, y: 9000, width: 400 })];
    await load();
    await settle(20); // (placed in the next frame)
    const [element] = findAll('sticky-note');
    const [x, y] = element.style.translate.split(' ').map(parseFloat);
    expect(x + parseFloat(element.style.width)).toBeLessThanOrEqual(window.innerWidth);
    expect(y + parseFloat(element.style.height)).toBeLessThanOrEqual(3000);
  });
});

describe('added, written, deleted', () => {
  it('a new note is added at once, ready to write; what is written is kept once typing stops', async () => {
    await load();
    await window.__tabazingStickyNotes.run('add');
    await settle();
    const [element] = findAll('sticky-note');
    const textarea = find('sticky-note-text', element);
    expect(root.activeElement).toBe(textarea);
    const added = sent().find((message) => message.action === 'add');
    expect(added).toMatchObject({ type: MESSAGE.STICKY_NOTES, item: { text: '', color: 'yellow', width: stickyPlacement().SIZES.width, height: stickyPlacement().SIZES.height } });
    textarea.value = 'Check the hero image';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    await settle(200);
    expect(actions()).not.toContain('update');
    await settle(400);
    expect(sent().filter((message) => message.action === 'update')).toEqual([expect.objectContaining({ id: added.item.id, change: { text: 'Check the hero image' } })]);
  });

  it('a new note left empty goes away, also when the page does', async () => {
    await load();
    await window.__tabazingStickyNotes.run('add');
    await settle();
    find('sticky-note-text').blur();
    await settle(10);
    expect(findAll('sticky-note')).toHaveLength(0);
    expect(actions()).toContain('remove');
    chrome.runtime.sendMessage.mockClear();
    await window.__tabazingStickyNotes.run('add');
    await settle();
    window.dispatchEvent(new Event('pagehide'));
    await settle();
    expect(findAll('sticky-note')).toHaveLength(0);
    expect(actions()).toEqual(['add', 'remove']);
  });

  it('deleted with its button, then back with Undo', async () => {
    state.items = [note()];
    await load();
    await click(find('sticky-note-delete'));
    expect(findAll('sticky-note')).toHaveLength(0);
    expect(sent().find((message) => message.action === 'remove')).toMatchObject({ ids: ['note0001'] });
    expect(find('sticky-notes-toast').textContent).toContain('Note deleted');
    await click(find('sticky-notes-undo'));
    expect(sent().find((message) => message.action === 'restore')).toMatchObject({ items: [expect.objectContaining({ id: 'note0001' })] });
    expect(findAll('sticky-note')).toHaveLength(1);
  });

  it('a page that has as many as it can keep says so instead', async () => {
    state.items = Array.from({ length: LIMITS.STICKY_NOTES_PER_PAGE_MAX }, (_, i) => note({ id: 'note' + String(i).padStart(4, '0') }));
    await load();
    await window.__tabazingStickyNotes.run('add');
    expect(actions()).not.toContain('add');
    expect(find('sticky-notes-toast').textContent).toContain('Full');
  });
});

describe('by keyboard', () => {
  it('the handle moves it with the arrows (Shift: further), kept once it stops; Enter writes, Delete deletes', async () => {
    state.items = [note()];
    await load();
    const [element] = findAll('sticky-note');
    const handle = find('sticky-note-handle', element);
    keyDown(handle, 'ArrowRight');
    keyDown(handle, 'ArrowDown', { shiftKey: true });
    expect(element.style.translate).toBe('110px 350px');
    await settle(500);
    expect(sent().find((message) => message.action === 'update')).toMatchObject({ id: 'note0001', change: { x: 110, y: 350, anchor: null } });
    keyDown(handle, 'Enter');
    expect(root.activeElement).toBe(find('sticky-note-text', element));
    keyDown(handle, 'Delete');
    await settle();
    expect(findAll('sticky-note')).toHaveLength(0);
  });

  it('the colours are a radio group: arrows pick the next, Escape closes it', async () => {
    state.items = [note()];
    await load();
    await click(find('sticky-note-color-button'));
    expect(find('sticky-note-colors').hidden).toBe(false);
    expect(root.activeElement.dataset.color).toBe('yellow');
    keyDown(root.activeElement, 'ArrowRight');
    expect(root.activeElement.dataset.color).toBe('pink');
    expect(find('sticky-note').querySelector('[aria-checked="true"]').dataset.color).toBe('pink');
    keyDown(root.activeElement, 'End');
    expect(root.activeElement.dataset.color).toBe('grey');
    keyDown(root.activeElement, 'Escape');
    expect(find('sticky-note-colors').hidden).toBe(true);
    expect(root.activeElement).toBe(find('sticky-note-color-button'));
    await settle();
    expect(sent().filter((message) => message.action === 'update').map((message) => message.change)).toEqual([{ color: 'pink' }, { color: 'grey' }]);
  });

  it('folds into a bubble and opens again', async () => {
    state.items = [note()];
    await load();
    await click(find('sticky-note-fold'));
    expect(find('sticky-note').classList.contains('folded')).toBe(true);
    expect(root.activeElement).toBe(find('sticky-note-bubble'));
    await click(find('sticky-note-bubble'));
    expect(find('sticky-note').classList.contains('folded')).toBe(false);
    expect(sent().filter((message) => message.action === 'update').map((message) => message.change)).toEqual([{ collapsed: true }, { collapsed: false }]);
  });
});
