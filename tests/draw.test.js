// draw.js (drawing on a page), a classic script: its source runs in the jsdom window after pageAnchors() and
// drawingGeometry(), as the background injects them. jsdom lays nothing out: the drawings' box is at the window's corner (a
// point on the window is the same point on the page), and no element is found under an object (it has no anchor).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MESSAGE, LIMITS } from '../utils/constants.js';
import { pageAnchors } from '../utils/page-anchors.js';
import { drawingGeometry } from '../utils/drawing-geometry.js';

const SOURCE = readFileSync(resolve(process.cwd(), 'draw.js'), 'utf8');
const names = (list) => Object.fromEntries(list.map((name) => [name, name]));
const TEXTS = {
  toolbar: 'Drawing tools', grip: 'Move the toolbar', properties: 'Style', surface: 'Drawing area',
  tools: { select: 'Select', pen: 'Pen', marker: 'Highlighter', line: 'Line', arrow: 'Arrow', rect: 'Rectangle', ellipse: 'Ellipse', text: 'Text', image: 'Picture', eraser: 'Eraser' },
  undo: 'Undo', redo: 'Redo', clear: 'Clear page', hide: 'Hide drawings', done: 'Done', stroke: 'Colour', fill: 'Fill', noFill: 'No fill', custom: 'Custom colour',
  colors: names(['black', 'grey', 'white', 'red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink']),
  width: 'Size', dash: 'Line style', dashes: names(['solid', 'dashed', 'dotted']), pattern: 'Fill pattern', patterns: names(['solid', 'hatch', 'cross', 'dots']),
  opacity: 'Opacity', radius: 'Corners', pen: 'Pen', pens: names(['smooth', 'pencil']), font: 'Font', fonts: names(['sans', 'serif', 'mono', 'hand']),
  forward: 'Forward', backward: 'Backward', duplicate: 'Duplicate', remove: 'Delete', snapping: 'Alt: no snapping', placeholder: 'Type here',
  cleared: 'Page cleared', hidden: 'Drawings hidden', show: 'Show', none: 'No drawings', full: 'Full', tooBig: 'Too big', imageTooBig: 'Picture too big', imageFailed: 'Bad picture',
  private: 'Not kept in private windows',
};
const rect = (more) => ({ id: 'rect0001', kind: 'rect', x: 100, y: 100, width: 100, height: 60, stroke: '#3b82f6', fill: '', pattern: 'solid', strokeWidth: 3, dash: 'solid', radius: 8, opacity: 1, z: 0, viewportWidth: 1024, anchor: null, t: 1, ...more });

let state; // what the background answers to 'state'
let root; // the drawings' closed shadow root
const sent = () => chrome.runtime.sendMessage.mock.calls.map(([message]) => message);
const saves = () => sent().filter((message) => message.action === 'save');
const find = (testid, within = root) => within.querySelector(`[data-testid="${testid}"]`);
const findAll = (testid, within = root) => [...within.querySelectorAll(`[data-testid="${testid}"]`)];
const settle = async (milliseconds = 20) => { await vi.advanceTimersByTimeAsync(milliseconds); };
const keyDown = async (key, more = {}, target = find('draw-surface')) => {
  const code = more.code || (/^[a-z]$/i.test(key) ? 'Key' + key.toUpperCase() : key);
  target.dispatchEvent(new KeyboardEvent('keydown', { key, code, bubbles: true, composed: true, cancelable: true, ...more }));
  await settle();
};
const click = async (element) => { element.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, button: 0 })); await settle(); };
function pointer(type, x, y, more = {}) {
  const event = new MouseEvent(type, { bubbles: true, composed: true, cancelable: true, clientX: x, clientY: y, button: 0, ...more });
  Object.defineProperty(event, 'pointerId', { value: 1 });
  Object.defineProperty(event, 'pointerType', { value: more.pointerType || 'mouse' });
  Object.defineProperty(event, 'pressure', { value: more.pressure ?? 0.5 });
  find('draw-surface').dispatchEvent(event);
}
async function drag(points, more = {}) {
  const [[x, y], ...rest] = points;
  pointer('pointerdown', x, y, more);
  for (const [nextX, nextY] of rest) { pointer('pointermove', nextX, nextY, more); await settle(); }
  const [lastX, lastY] = points[points.length - 1];
  pointer('pointerup', lastX, lastY, more);
  await settle();
}
const items = () => findAll('draw-object');
async function load() {
  const attach = Element.prototype.attachShadow;
  const spy = vi.spyOn(Element.prototype, 'attachShadow').mockImplementation(function (options) { root = attach.call(this, options); return root; });
  pageAnchors(true);
  drawingGeometry(true);
  try { new Function(SOURCE)(); } finally { spy.mockRestore(); }
  await settle();
}
const open = async () => { await window.__tabazingDraw.run('toggle'); await settle(); };
const lastSaved = () => saves().at(-1);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => setTimeout(() => callback(performance.now()), 16));
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => clearTimeout(id));
  document.body.innerHTML = '<main><p>Some page</p></main>';
  Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, get: () => 3000 });
  document.elementsFromPoint = () => [];
  state = { items: [], images: {}, texts: TEXTS, hidden: false, rev: '', key: 'https://page.example/', dir: 'ltr', lang: 'en' };
  chrome.runtime.sendMessage.mockImplementation(async (message) => {
    if (message.action === 'state') return structuredClone(state);
    if (message.action === 'save') return { count: 1, images: Object.keys(message.images || {}), rev: 'r' + saves().length };
    if (message.action === 'hide') { state.hidden = message.hidden; return { hidden: message.hidden }; }
    return {};
  });
});
afterEach(() => {
  if (window.__tabazingDraw) window.__tabazingDraw.stop();
  delete window.__tabazingPageAnchors;
  delete window.__tabazingDrawingGeometry;
  delete document.documentElement.scrollHeight;
  delete document.elementsFromPoint;
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('sends the message type the background listens for, and keeps its copies of the limits', () => {
  expect(SOURCE).toContain(`const DRAW = '${MESSAGE.DRAW}';`);
  expect(SOURCE).toContain(`const ITEMS_MAX = ${LIMITS.DRAWING_ITEMS_PER_PAGE_MAX};`);
  expect(SOURCE).toContain(`const POINTS_MAX = ${LIMITS.DRAWING_POINTS_MAX};`);
  expect(SOURCE).toContain(`const TEXT_MAX = ${LIMITS.DRAWING_TEXT_MAX};`);
  expect(SOURCE).toContain(`const IMAGE_MAX = ${LIMITS.DRAWING_IMAGE_MAX.toLocaleString('en').replace(/,/g, '_')};`);
  expect(SOURCE).toContain(`const PAGE_MAX = ${LIMITS.DRAWING_PAGE_MAX.toLocaleString('en').replace(/,/g, '_')};`);
});

describe('on the page', () => {
  it('draws the page’s objects where they were put, without catching the page’s clicks; a second copy does nothing', async () => {
    state.items = [
      rect({ fill: '#ef4444', pattern: 'hatch', opacity: 0.5 }),
      { id: 'mark0001', kind: 'marker', points: [10, 10, 200, 12], stroke: '#facc15', strokeWidth: 20, opacity: 0.5, z: 1, viewportWidth: 1024, anchor: null },
    ];
    await load();
    expect(sent().map((message) => message.action)).toEqual(['state']);
    expect(document.querySelectorAll('windowful-drawing')).toHaveLength(1);
    const [shape] = findAll('draw-object', find('draw-layer'));
    expect(shape.dataset.kind).toBe('rect');
    expect(shape.getAttribute('opacity')).toBe('0.5');
    expect(shape.firstChild.getAttribute('fill')).toBe('url(#pattern-hatch-ef4444)');
    expect(find('draw-pattern').id).toBe('pattern-hatch-ef4444');
    expect(findAll('draw-object', find('draw-markers')).map((element) => element.dataset.kind)).toEqual(['marker']);
    expect(find('draw-surface').hidden).toBe(true);
    expect(find('draw-dock').hidden).toBe(true);
    new Function(SOURCE)();
    expect(document.querySelectorAll('windowful-drawing')).toHaveLength(1);
  });

  it('a page the window got narrower than: an object put further right comes back into it', async () => {
    state.items = [rect({ x: 1400, viewportWidth: 1600 })];
    await load();
    const dx = Number(items()[0].getAttribute('transform').match(/translate\((-?[\d.]+)/)[1]);
    expect(1400 + dx + 100).toBeLessThanOrEqual(1024);
  });
});

describe('drawing', () => {
  it('opens a toolbar on the pen, its tools reached by their keys and by the arrow keys; Esc closes it, the drawings stay', async () => {
    await load();
    await open();
    expect(find('draw-dock').hidden).toBe(false);
    expect(find('draw-toolbar').getAttribute('role')).toBe('toolbar');
    expect(find('draw-tool-pen').getAttribute('aria-pressed')).toBe('true');
    expect(find('draw-tool-pen').getAttribute('aria-keyshortcuts')).toBe('P');
    expect(root.activeElement).toBe(find('draw-tool-pen'));
    await keyDown('ArrowRight', {}, find('draw-tool-pen'));
    expect(root.activeElement).toBe(find('draw-tool-marker'));
    expect(find('draw-tool-marker').tabIndex).toBe(0);
    expect(find('draw-tool-pen').tabIndex).toBe(-1);
    await keyDown('r');
    expect(find('draw-tool-rect').getAttribute('aria-pressed')).toBe('true');
    expect(find('draw-fill-row').hidden).toBe(false);
    expect(find('draw-radius-row').hidden).toBe(false);
    await keyDown('h');
    expect(find('draw-fill-row').hidden).toBe(true);
    expect(find('draw-dash-row').hidden).toBe(true);
    await keyDown('Escape');
    expect(find('draw-dock').hidden).toBe(true);
    expect(find('draw-surface').hidden).toBe(true);
  });

  it('a pen stroke: its points and pressures, kept for the page (only what changed)', async () => {
    await load();
    await open();
    await drag([[100, 100], [120, 110], [140, 130], [180, 140]], { pointerType: 'pen', pressure: 0.8 });
    expect(items()).toHaveLength(1);
    expect(items()[0].dataset.kind).toBe('pen');
    expect(findAll('draw-draft')).toEqual([]); // (drawn again as it grew, never left behind)
    await settle(400);
    const [message] = saves();
    expect(message).toMatchObject({ key: 'https://page.example/', remove: [], images: {} });
    expect(message.put).toHaveLength(1);
    expect(message.put[0]).toMatchObject({ kind: 'pen', pen: 'smooth', stroke: '#1f2937', strokeWidth: 4, viewportWidth: 1024, anchor: null });
    expect(message.put[0].points.slice(0, 2)).toEqual([100, 100]);
    expect(message.put[0].points.slice(-2)).toEqual([180, 140]);
    expect(message.put[0].pressures.every((pressure) => pressure === 0.8)).toBe(true);
    await drag([[300, 300], [320, 300]]);
    await settle(400);
    expect(lastSaved().put).toHaveLength(1);
    expect(lastSaved().put[0].id).not.toBe(message.put[0].id);
  });

  it('a rectangle dragged out; Shift makes it a square; undo and redo', async () => {
    await load();
    await open();
    await keyDown('r');
    await drag([[100, 100], [150, 140], [200, 180]]);
    await drag([[300, 300], [340, 320], [380, 330]], { shiftKey: true });
    await settle(400);
    expect(lastSaved().put.map(({ x, y, width, height }) => ({ x, y, width, height }))).toEqual([{ x: 100, y: 100, width: 100, height: 80 }, { x: 300, y: 300, width: 80, height: 80 }]);
    expect(find('draw-undo').disabled).toBe(false);
    await keyDown('z', { ctrlKey: true });
    expect(items()).toHaveLength(1);
    await settle(400);
    expect(lastSaved().remove).toHaveLength(1);
    await keyDown('z', { ctrlKey: true, shiftKey: true });
    expect(items()).toHaveLength(2);
    await click(find('draw-undo'));
    await click(find('draw-undo'));
    expect(items()).toHaveLength(0);
    expect(find('draw-undo').disabled).toBe(true);
    await keyDown('y', { ctrlKey: true });
    expect(items()).toHaveLength(1);
  });

  it('a click with a shape tool puts one of a usual size there, selected', async () => {
    await load();
    await open();
    await keyDown('o');
    await drag([[300, 200]]);
    expect(items()[0].dataset.kind).toBe('ellipse');
    expect(find('draw-tool-select').getAttribute('aria-pressed')).toBe('true');
    expect(findAll('draw-selection')).toHaveLength(1);
    expect(findAll('draw-handle')).toHaveLength(8);
  });

  it('text: written where the page was clicked, kept as it is closed; an empty one goes', async () => {
    await load();
    await open();
    await keyDown('t');
    pointer('pointerdown', 200, 150);
    await settle();
    const editor = find('draw-text-editor');
    expect(editor.placeholder).toBe('Type here');
    editor.value = 'Hello\nthere';
    await keyDown('Escape', {}, editor);
    expect(find('draw-text-editor')).toBeNull();
    expect(items()[0].dataset.kind).toBe('text');
    expect([...items()[0].querySelectorAll('tspan')].map((span) => span.textContent)).toEqual(['Hello', 'there']);
    await settle(400);
    expect(lastSaved().put[0]).toMatchObject({ kind: 'text', text: 'Hello\nthere', fontSize: 24, font: 'sans' });
    expect(find('draw-dock').hidden).toBe(false); // (Esc closed the text, not the drawing)
  });

  it('the eraser takes away the objects it goes over, as one change', async () => {
    state.items = [rect(), rect({ id: 'rect0002', x: 400 })];
    await load();
    await open();
    await keyDown('e');
    await drag([[100, 130], [150, 130], [400, 130]]);
    expect(items()).toHaveLength(0);
    await keyDown('z', { ctrlKey: true });
    expect(items()).toHaveLength(2);
  });
});

describe('the selection', () => {
  it('selected by a click, a Shift-click or a marquee; Escape lets go, then closes', async () => {
    state.items = [rect(), rect({ id: 'rect0002', x: 400 })];
    await load();
    await open();
    await keyDown('v');
    await drag([[100, 130]]);
    expect(findAll('draw-selection')).toHaveLength(1);
    expect(find('draw-arrange-row').hidden).toBe(false);
    await drag([[400, 130]], { shiftKey: true });
    expect(findAll('draw-selection')).toHaveLength(2);
    await drag([[10, 10], [50, 50]]);
    expect(findAll('draw-selection')).toHaveLength(0);
    await drag([[50, 50], [300, 200], [600, 300]]);
    expect(findAll('draw-selection')).toHaveLength(2);
    await keyDown('Escape');
    expect(findAll('draw-selection')).toHaveLength(0);
    expect(find('draw-dock').hidden).toBe(false);
    await keyDown('Escape');
    expect(find('draw-dock').hidden).toBe(true);
  });

  it('moved by a drag, snapping to another object’s edge with guides (not with Alt), and by the arrow keys', async () => {
    state.items = [rect(), rect({ id: 'rect0002', x: 400, y: 300 })];
    await load();
    await open();
    await keyDown('v');
    pointer('pointerdown', 400, 330);
    pointer('pointermove', 410, 330);
    await settle();
    pointer('pointermove', 400 - 296, 330); // (its left edge 4 pixels from the other's)
    await settle();
    expect(findAll('draw-guide').length).toBeGreaterThan(0);
    expect(findAll('draw-handle')).toHaveLength(0);
    pointer('pointerup', 104, 330);
    await settle();
    expect(findAll('draw-guide')).toHaveLength(0);
    await settle(400);
    expect(lastSaved().put).toEqual([expect.objectContaining({ id: 'rect0002', x: 100, y: 300 })]);
    await drag([[100, 330], [110, 330], [104, 330]], { altKey: true });
    await settle(400);
    expect(lastSaved().put).toEqual([expect.objectContaining({ id: 'rect0002', x: 104, y: 300 })]);
    await keyDown('ArrowDown');
    await keyDown('ArrowRight', { shiftKey: true });
    await settle(400);
    expect(lastSaved().put).toEqual([expect.objectContaining({ id: 'rect0002', x: 114, y: 301 })]);
  });

  it('resized by a handle; Tab goes from object to object', async () => {
    state.items = [rect(), rect({ id: 'rect0002', x: 400 })];
    await load();
    await open();
    await keyDown('v');
    await keyDown('Tab');
    expect(findAll('draw-selection')).toHaveLength(1);
    const handle = findAll('draw-handle').find((element) => element.dataset.handle === 'se');
    const x = Number(handle.getAttribute('x')) + 4, y = Number(handle.getAttribute('y')) + 4;
    await drag([[x, y], [x + 20, y + 20], [x + 50, y + 40]]);
    await settle(400);
    expect(lastSaved().put).toEqual([expect.objectContaining({ id: 'rect0001', x: 100, y: 100, width: 150, height: 100 })]);
    await keyDown('Tab');
    await settle(400);
    await keyDown('Delete');
    await settle(400);
    expect(lastSaved().remove).toEqual(['rect0002']);
  });

  it('restyled from the panel, live: colour, opacity (one change to undo), fill pattern', async () => {
    state.items = [rect()];
    await load();
    await open();
    await keyDown('v');
    await drag([[100, 130]]);
    const red = findAll('draw-stroke-swatch').find((element) => element.dataset.value === '#ef4444');
    await click(red);
    expect(red.getAttribute('aria-checked')).toBe('true');
    const opacity = find('draw-opacity');
    for (const value of ['80', '60', '40']) { opacity.value = value; opacity.dispatchEvent(new Event('input', { bubbles: true })); }
    opacity.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(items()[0].getAttribute('opacity')).toBe('0.4');
    expect(find('draw-pattern-row').hidden).toBe(true);
    await click(findAll('draw-fill-swatch').find((element) => element.dataset.value === '#22c55e'));
    expect(find('draw-pattern-row').hidden).toBe(false);
    await click(find('draw-pattern-dots'));
    await settle(400);
    expect(lastSaved().put[0]).toMatchObject({ stroke: '#ef4444', opacity: 0.4, fill: '#22c55e', pattern: 'dots' });
    await keyDown('z', { ctrlKey: true });
    await keyDown('z', { ctrlKey: true });
    await keyDown('z', { ctrlKey: true });
    await settle(400);
    expect(lastSaved().put[0]).toMatchObject({ stroke: '#ef4444', opacity: 1, fill: '' });
  });

  it('duplicated (Ctrl+D), copied and pasted, brought forward and sent back', async () => {
    state.items = [rect(), rect({ id: 'rect0002', x: 400, z: 1 })];
    await load();
    await open();
    await keyDown('v');
    await drag([[100, 130]]);
    await keyDown('d', { ctrlKey: true });
    expect(items()).toHaveLength(3);
    await settle(400);
    expect(lastSaved().put).toEqual([expect.objectContaining({ x: 116, y: 116, z: 2 })]);
    await keyDown('[');
    await keyDown('[');
    await settle(400);
    expect(lastSaved().put.map((item) => item.z).sort()).toEqual([0, 1, 2]);
    expect(items().length).toBe(3);
    await keyDown('c', { ctrlKey: true });
    const paste = new Event('paste', { bubbles: true, composed: true, cancelable: true });
    find('draw-surface').dispatchEvent(paste);
    await settle();
    expect(items()).toHaveLength(4);
  });
});

describe('the page’s drawings', () => {
  it('Clear page takes them all away, and its toast’s Undo brings them back', async () => {
    state.items = [rect(), rect({ id: 'rect0002', x: 400 })];
    await load();
    await open();
    await click(find('draw-clear'));
    expect(items()).toHaveLength(0);
    expect(find('draw-toast').textContent).toContain('Page cleared');
    await click(find('draw-toast-action'));
    expect(items()).toHaveLength(2);
  });

  it('Hide drawings on this page: put away and drawing stops; Show brings them back', async () => {
    state.items = [rect()];
    await load();
    await open();
    await click(find('draw-hide'));
    await settle();
    expect(sent().filter((message) => message.action === 'hide')).toEqual([expect.objectContaining({ hidden: true })]);
    expect(items()).toHaveLength(0);
    expect(find('draw-dock').hidden).toBe(true);
    expect(find('draw-toast').textContent).toContain('Drawings hidden');
    await click(find('draw-toast-action'));
    await settle();
    expect(sent().filter((message) => message.action === 'hide').at(-1)).toMatchObject({ hidden: false });
    expect(items()).toHaveLength(1);
    expect(find('draw-dock').hidden).toBe(false);
  });

  it('in a private window: says nothing is kept, and keeps nothing', async () => {
    state.private = true;
    await load();
    await open();
    expect(find('draw-toast').textContent).toContain('Not kept in private windows');
    await drag([[100, 100], [150, 150]]);
    await settle(1000);
    expect(items()).toHaveLength(1);
    expect(saves()).toEqual([]);
  });

  it('kept before the page goes, and drawn again when told to (the tab went to another page)', async () => {
    await load();
    await open();
    await drag([[100, 100], [150, 150]]);
    window.dispatchEvent(new Event('pagehide'));
    await settle();
    expect(saves()).toHaveLength(1);
    state = { ...state, key: 'https://page.example/other', items: [rect()], rev: 'other' };
    await window.__tabazingDraw.run('refresh');
    await settle();
    expect(find('draw-dock').hidden).toBe(true);
    expect(items().map((element) => element.dataset.kind)).toEqual(['rect']);
  });
});
