// sticky-notes.js (a page's sticky notes), a classic script: its source runs in the jsdom window after stickyPlacement(), as
// the background injects them. jsdom lays nothing out and has no elementsFromPoint: the page is given a height, and no
// element is found under a note (it is kept where it is on the page, without an anchor).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MESSAGE, LIMITS } from '../utils/constants.js';
import { stickyPlacement, STICKY_COLORS } from '../utils/sticky-notes.js';
import { pageAnchors } from '../utils/page-anchors.js';

const SOURCE = readFileSync(resolve(process.cwd(), 'sticky-notes.js'), 'utf8');
const TEXTS = {
  note: 'Sticky note', placeholder: 'Write a note…', move: 'Move', resize: 'Resize', color: 'Note colour', colors: Object.fromEntries(STICKY_COLORS.map((color) => [color, color])),
  collapse: 'Fold', expand: 'Open', remove: 'Delete', removed: 'Note deleted', undo: 'Undo', full: 'Full', duplicate: 'Duplicate', copy: 'Copy text', copied: 'Copied',
  copyFailed: 'Couldn’t copy', hidden: 'Notes hidden', show: 'Show', none: 'No notes here', today: 'Today {time}', yesterday: 'Yesterday {time}',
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
  pageAnchors(true);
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
    if (message.action === 'hide') { state.hidden = message.hidden; return { hidden: message.hidden }; }
    return {};
  });
});
afterEach(() => {
  if (window.__tabazingStickyNotes) window.__tabazingStickyNotes.stop();
  delete window.__tabazingStickyPlacement;
  delete window.__tabazingPageAnchors;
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
    state.items = [note({ x: 5000, y: 9000, width: 400, sized: true })];
    await load();
    await settle(20); // (placed in the next frame)
    const [element] = findAll('sticky-note');
    const [x, y] = element.style.translate.split(' ').map(parseFloat);
    expect(x + parseFloat(element.style.width)).toBeLessThanOrEqual(window.innerWidth);
    expect(y + parseFloat(element.style.height)).toBeLessThanOrEqual(3000);
  });

  it('once taken down (an extension reload), the page changing brings none back', async () => {
    state.items = [note(), note({ id: 'note0002', x: 500 })]; // (each one watches the page: one watcher for them all)
    await load();
    window.__tabazingStickyNotes.stop();
    document.documentElement.append(document.createElement('div'));
    await settle();
    expect(document.querySelectorAll('windowful-sticky-notes')).toHaveLength(0);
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
    expect(added).toMatchObject({ type: MESSAGE.STICKY_NOTES, item: { text: '', color: 'yellow', width: stickyPlacement(false, pageAnchors()).SIZES.width, height: stickyPlacement(false, pageAnchors()).SIZES.height } });
    textarea.value = 'Check the hero image';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    await settle(200);
    expect(actions()).not.toContain('update');
    await settle(400);
    expect(sent().filter((message) => message.action === 'update')).toEqual([expect.objectContaining({ id: added.item.id, change: { text: 'Check the hero image', edited: expect.any(Number) } })]);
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
    await settle(200); // (it lifts off first)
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

  it('what the background couldn’t keep says so (the storage full, or not), the text left in the note', async () => {
    state.items = [note()];
    state.texts = { ...TEXTS, saveFailed: 'Couldn’t save', storageFull: 'Storage full' };
    let answer = { failed: true, quota: true };
    const base = chrome.runtime.sendMessage.getMockImplementation();
    chrome.runtime.sendMessage.mockImplementation(async (message) => (message.action === 'update' ? answer : base(message)));
    await load();
    const textarea = find('sticky-note-text');
    textarea.value = 'Longer text';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    await settle(1000);
    expect(find('sticky-notes-toast').textContent).toContain('Storage full');
    expect(textarea.value).toBe('Longer text');
    answer = { failed: true };
    textarea.value = 'Longer text still';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    await settle(1000);
    expect(find('sticky-notes-toast').textContent).toContain('Couldn’t save');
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
    await settle(200);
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

  it('its tools are a toolbar: one Tab stop, the arrows go along it', async () => {
    state.items = [note()];
    await load();
    const tools = ['sticky-note-copy', 'sticky-note-duplicate', 'sticky-note-color-button', 'sticky-note-fold', 'sticky-note-delete'].map((testid) => find(testid));
    expect(tools.map((tool) => tool.tabIndex)).toEqual([0, -1, -1, -1, -1]);
    tools[0].focus();
    keyDown(tools[0], 'ArrowRight');
    expect(root.activeElement).toBe(tools[1]);
    keyDown(tools[1], 'End');
    expect(root.activeElement).toBe(tools[4]);
    keyDown(tools[4], 'ArrowLeft');
    expect(root.activeElement).toBe(tools[3]);
    expect(tools.map((tool) => tool.tabIndex)).toEqual([-1, -1, -1, 0, -1]);
    expect(findAll('sticky-note')).toHaveLength(1);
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

describe('the text shown', () => {
  it('a "- [ ] " line is a box to tick (which changes the text), a web address a link, markup only text; a click elsewhere writes', async () => {
    const text = '- [ ] milk\n- [x] bread\nsee https://example.com/list). <b>bold</b>';
    state.items = [note({ text })];
    await load();
    const [first, second] = findAll('sticky-note-check');
    expect([first.getAttribute('aria-checked'), second.getAttribute('aria-checked')]).toEqual(['false', 'true']);
    const link = find('sticky-note-link');
    expect([link.href, link.target, link.rel]).toEqual(['https://example.com/list', '_blank', 'noopener noreferrer']);
    expect(find('sticky-note-display').querySelector('b')).toBeNull();
    expect(find('sticky-note-display').textContent).toContain('<b>bold</b>');
    await click(first);
    expect(findAll('sticky-note-check')[0].getAttribute('aria-checked')).toBe('true');
    expect(sent().find((message) => message.action === 'update')).toMatchObject({ change: { text: text.replace('[ ]', '[x]') } });
    expect(find('sticky-note').classList.contains('editing')).toBe(false);
    await click(findAll('sticky-note-line')[2]);
    expect(find('sticky-note').classList.contains('editing')).toBe(true);
    expect(root.activeElement).toBe(find('sticky-note-text'));
    expect(find('sticky-note-text').value).toBe(text.replace('[ ]', '[x]'));
  });

  it('its band says when it was last written; folded, its first words show beside it', async () => {
    vi.setSystemTime(new Date(2026, 5, 15, 12, 0));
    const at = (...parts) => new Date(...parts).getTime();
    state.items = [
      note({ edited: at(2026, 5, 15, 11, 0) }), note({ id: 'note0002', edited: at(2026, 5, 14, 9, 5) }), note({ id: 'note0003', edited: at(2026, 2, 3) }),
      note({ id: 'note0004', edited: at(2024, 2, 3), collapsed: true, text: '- [ ] milk\n  and   bread' }),
    ];
    await load();
    expect(findAll('sticky-note-when').map((element) => element.textContent.replace(/\s/g, ' '))).toEqual([
      expect.stringMatching(/^Today 11:00/), expect.stringMatching(/^Yesterday 9:05/), 'Mar 3', 'Mar 3, 2024',
    ]);
    expect(find('sticky-note-peek', findAll('sticky-note')[3]).textContent).toBe('milk and bread');
  });
});

describe('more', () => {
  it('the note used goes on top of the others, kept so', async () => {
    state.items = [note({ z: 3 }), note({ id: 'note0002', z: 5 })];
    await load();
    const [first, second] = findAll('sticky-note');
    expect([first.style.zIndex, second.style.zIndex]).toEqual(['3', '5']);
    find('sticky-note-handle', first).focus();
    await settle();
    expect(first.style.zIndex).toBe('6');
    expect(sent().filter((message) => message.action === 'update')).toEqual([expect.objectContaining({ id: 'note0001', change: { z: 6 } })]);
    find('sticky-note-handle', second).focus();
    find('sticky-note-handle', first).focus();
    await settle();
    expect(sent().filter((message) => message.action === 'update').map((message) => message.change.z)).toEqual([6, 7, 8]);
  });

  it('grows with its text until it is resized by hand', async () => {
    state.items = [note()];
    await load();
    const [element] = findAll('sticky-note');
    expect([element.style.height, element.style.minHeight]).toEqual(['', '180px']);
    keyDown(find('sticky-note-resize'), 'ArrowDown');
    expect([element.style.height, element.style.minHeight]).toEqual(['190px', '']);
    await settle(500);
    expect(sent().find((message) => message.action === 'update')).toMatchObject({ change: { width: 240, height: 190, sized: true } });
  });

  it('Ctrl+D on its band adds a copy a little further down; Ctrl+C (or its button) copies its text', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    try {
      state.items = [note({ color: 'green', sized: true })];
      await load();
      const handle = find('sticky-note-handle');
      keyDown(handle, 'd', { code: 'KeyD', ctrlKey: true });
      await settle();
      expect(sent().find((message) => message.action === 'add').item).toMatchObject({ text: 'Remember the footer', color: 'green', x: 128, y: 328, width: 240, height: 180, sized: true });
      expect(findAll('sticky-note')).toHaveLength(2);
      keyDown(handle, 'c', { code: 'KeyC', ctrlKey: true });
      await settle();
      expect(writeText).toHaveBeenLastCalledWith('Remember the footer');
      expect(find('sticky-notes-toast').textContent).toBe('Copied');
      await click(find('sticky-note-copy'));
      expect(writeText).toHaveBeenCalledTimes(2);
    } finally { delete navigator.clipboard; }
  });

  it('the page tool puts the page’s notes away (kept so) and shows them again, as does the toast’s Show; none there says so', async () => {
    state.items = [note()];
    await load();
    await window.__tabazingStickyNotes.run('toggle');
    await settle(200);
    expect(findAll('sticky-note')).toHaveLength(0);
    expect(state.hidden).toBe(true);
    expect(find('sticky-notes-toast').textContent).toContain('Notes hidden');
    await click(find('sticky-notes-undo'));
    await settle();
    expect(state.hidden).toBe(false);
    expect(findAll('sticky-note')).toHaveLength(1);
    await window.__tabazingStickyNotes.run('toggle');
    await window.__tabazingStickyNotes.run('toggle');
    await settle(200);
    expect(findAll('sticky-note')).toHaveLength(1);
    window.__tabazingStickyNotes.stop();
    state.items = [];
    chrome.runtime.sendMessage.mockClear();
    await load();
    await window.__tabazingStickyNotes.run('toggle');
    expect(find('sticky-notes-toast').textContent).toBe('No notes here');
    expect(actions()).toEqual(['state']);
  });

  it('the switcher going to a note: shown (also when put away), its band focused and flashed', async () => {
    state.items = [note(), note({ id: 'note0002', x: 400 })];
    state.hidden = true;
    await load();
    expect(findAll('sticky-note')).toHaveLength(0);
    window.__tabazingStickyNotes.run('reveal', { id: 'note0002' });
    await settle(100);
    const [, second] = findAll('sticky-note');
    expect(state.hidden).toBe(false);
    expect(root.activeElement).toBe(find('sticky-note-handle', second));
    expect(second.classList.contains('flash')).toBe(true);
    await settle(1500);
    expect(second.classList.contains('flash')).toBe(false);
  });
});
