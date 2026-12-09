import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MESSAGE } from '../utils/constants.js';

// The photo editor page: photo-editor.js runs at import (top-level await) against its own markup. jsdom draws nothing (no
// canvas 2D, WebGL, workers or IndexedDB), so canvases get a context that only remembers, pictures decode to a size given
// here, and the export, the hand-off from other pages and the session kept are stand-ins.
const fakes = vi.hoisted(() => ({
  size: { width: 40, height: 30 }, session: null, getFile: null, downloadBlob: null, convertPicture: null, clearSession: null, saveSession: null,
}));
vi.mock('../utils/studio-handoff.js', () => ({ getFile: (...args) => fakes.getFile(...args) }));
vi.mock('../utils/download-names.js', async (original) => ({ ...(await original()), downloadBlob: (...args) => fakes.downloadBlob(...args) }));
vi.mock('../utils/image-convert.js', async (original) => ({ ...(await original()), convertPicture: (...args) => fakes.convertPicture(...args) }));
vi.mock('../utils/image-batch.js', async (original) => ({ ...(await original()), writableFormats: async () => ['png', 'jpeg', 'webp'] }));
vi.mock('../utils/photo-editor/gl-adjust.js', () => ({ createGlAdjuster: () => null }));
vi.mock('../utils/photo-editor/autosave.js', () => ({
  keptLayers: async (layers) => ({ layers, bytes: 0 }),
  saveSession: (...args) => fakes.saveSession(...args),
  loadSession: async () => fakes.session,
  clearSession: (...args) => fakes.clearSession(...args),
}));

const BODY = readFileSync(resolve(process.cwd(), 'markup/photo-editor.html'), 'utf8')
  .match(/<body[^>]*>([\s\S]*)<\/body>/)[1]
  .replace(/<script[\s\S]*?<\/script>/g, '');

const byTestId = (id, root = document) => root.querySelector(`[data-testid="${id}"]`);
const allByTestId = (id, root = document) => [...root.querySelectorAll(`[data-testid="${id}"]`)];
const flush = async () => { for (let i = 0; i < 12; i++) await new Promise((done) => setTimeout(done, 0)); };
const key = (name, options = {}, target = document.body) => target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...options }));
const click = async (testid) => { byTestId(testid).click(); await flush(); };
const tool = (name) => allByTestId('photo-tool').find((button) => button.dataset.tool === name);
const layerNames = () => allByTestId('photo-layer-name-text').map((name) => name.textContent);
const historySteps = () => allByTestId('photo-history-step').map((step) => step.textContent);

// A 2D context that keeps what is set on it and draws nothing.
function fakeContext(canvas) {
  const context = {
    canvas,
    measureText: (text) => ({ width: String(text).length * 8 }),
    getImageData: (x, y, width, height) => ({ data: new Uint8ClampedArray(width * height * 4), width, height }),
    createImageData: (width, height) => ({ data: new Uint8ClampedArray(width * height * 4), width, height }),
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
    createPattern: () => ({ setTransform() {} }),
    isPointInPath: () => false,
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
  };
  return new Proxy(context, { get: (target, name) => (name in target ? target[name] : () => {}), set: (target, name, value) => { target[name] = value; return true; } });
}

// Each import adds its listeners to the same document and window: the last page's are taken off before the next one.
const added = [];
for (const target of [document, window]) {
  const add = target.addEventListener.bind(target);
  target.addEventListener = (...args) => { added.push([target, args]); add(...args); };
}

let editor;
async function open(query = '') {
  for (const [target, args] of added.splice(0)) target.removeEventListener(...args);
  document.body.innerHTML = BODY;
  window.history.replaceState(null, '', `/markup/photo-editor.html${query}`);
  vi.resetModules();
  editor = await import('../photo-editor.js');
  await flush();
}
async function openPicture(name = 'Holiday.png', size = { width: 40, height: 30 }) {
  await open();
  fakes.size = size;
  const input = byTestId('photo-file-input');
  Object.defineProperty(input, 'files', { configurable: true, value: [new File(['picture'], name, { type: 'image/png' })] });
  input.dispatchEvent(new Event('change'));
  await flush();
}

beforeEach(() => {
  fakes.session = null;
  fakes.getFile = vi.fn(async () => null);
  fakes.downloadBlob = vi.fn(async () => 1);
  fakes.clearSession = vi.fn(async () => {});
  fakes.saveSession = vi.fn(async () => true);
  fakes.convertPicture = vi.fn(async (picture, name, { target }) => [{ blob: new Blob(['exported'], { type: `image/${target}` }), name: `${name}.${target}`, width: picture.width, height: picture.height }]);
  const contexts = new WeakMap();
  HTMLCanvasElement.prototype.getContext = function (type) {
    if (type !== '2d') return null;
    if (!contexts.has(this)) contexts.set(this, fakeContext(this));
    return contexts.get(this);
  };
  HTMLCanvasElement.prototype.toBlob = function (callback, type = 'image/png') { setTimeout(() => callback(new Blob(['png'], { type })), 0); };
  HTMLCanvasElement.prototype.toDataURL = () => 'data:image/png;base64,AAAA';
  globalThis.ImageData ||= class { constructor(data, width, height) { Object.assign(this, { data, width, height }); } };
  globalThis.createImageBitmap = vi.fn(async () => ({ ...fakes.size, close() {} }));
  if (!HTMLDialogElement.prototype.showModal) HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
});

describe('opening a picture', () => {
  it('starts on the drop page; a chosen file opens the editor with its name, size and one layer', async () => {
    await openPicture('Holiday.png');
    expect(byTestId('photo-start').hidden).toBe(true);
    expect(byTestId('photo-editor').hidden).toBe(false);
    expect(byTestId('photo-file-name').textContent).toBe('Holiday');
    expect(byTestId('photo-file-facts').textContent).toBe('40 × 30 · 1 layer');
    expect(document.title).toContain('Holiday');
    expect(layerNames()).toEqual(['Background']);
    expect(historySteps()).toEqual(['Open']);
    expect(byTestId('photo-undo').disabled).toBe(true);
  });

  it('says why an empty file can’t be opened, staying on the start page', async () => {
    await open();
    await editor.openBlob(new Blob([]), 'empty.png');
    expect(byTestId('photo-load-status').textContent).toBe('This file can’t be read as a picture.');
    expect(byTestId('photo-start').hidden).toBe(false);
  });

  it('turns down a link that isn’t one', async () => {
    await open();
    byTestId('photo-url').value = 'not a link';
    byTestId('photo-url-form').dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    expect(byTestId('photo-load-status').textContent).not.toBe('');
    expect(byTestId('photo-start').hidden).toBe(false);
  });

  it('?pending= takes the picture the background fetched, and says why when it couldn’t', async () => {
    const send = vi.spyOn(chrome.runtime, 'sendMessage').mockResolvedValue({ ok: true, file: 'kept-1' });
    fakes.getFile = vi.fn(async () => ({ blob: new Blob(['picture'], { type: 'image/png' }), name: 'cat', extension: 'png' }));
    await open('?pending=abc');
    expect(send).toHaveBeenCalledWith({ type: MESSAGE.PHOTO_EDITOR, action: 'take', key: 'abc' });
    expect(fakes.getFile).toHaveBeenCalledWith('kept-1');
    expect(byTestId('photo-file-name').textContent).toBe('cat');
    expect(location.search).toBe('');

    send.mockResolvedValue({ ok: false, reason: 'too-large' });
    await open('?pending=def');
    expect(byTestId('photo-load-status').textContent).toBe('The picture is too large to open (over 64 MB).');
  });

  it('?file= opens the picture Image tools kept', async () => {
    fakes.getFile = vi.fn(async () => ({ blob: new Blob(['picture'], { type: 'image/webp' }), name: 'logo', extension: 'webp' }));
    await open('?file=xyz');
    expect(fakes.getFile).toHaveBeenCalledWith('xyz');
    expect(byTestId('photo-editor').hidden).toBe(false);
  });
});

describe('the work kept from last time', () => {
  const session = () => ({ name: 'Sunset', width: 50, height: 20, savedAt: Date.UTC(2025, 0, 2, 10, 30), activeLayerId: 'b', layers: [
    { id: 'a', kind: 'raster', name: 'Background', visible: true, opacity: 1, blend: 'source-over', blob: new Blob(['png'], { type: 'image/png' }) },
    { id: 'b', kind: 'text', name: 'Title', visible: true, opacity: 1, blend: 'source-over', text: 'Hello', font: 'system-ui, sans-serif', size: 20, weight: 700, matrix: [1, 0, 0, 1, 0, 0] },
  ] });

  it('is offered, and restores every layer', async () => {
    fakes.session = session();
    fakes.size = { width: 50, height: 20 };
    await open();
    expect(byTestId('photo-restore').hidden).toBe(false);
    expect(byTestId('photo-restore-text').textContent).toContain('Sunset (50 × 20)');
    await click('photo-restore-yes');
    expect(byTestId('photo-editor').hidden).toBe(false);
    expect(layerNames()).toEqual(['Title', 'Background']);
    expect(editor.state.doc.activeId).toBe('b');
  });

  it('can be let go', async () => {
    fakes.session = session();
    await open();
    await click('photo-restore-no');
    expect(byTestId('photo-restore').hidden).toBe(true);
    expect(fakes.clearSession).toHaveBeenCalled();
  });

  it('is kept as the picture changes', async () => {
    await openPicture();
    await editor.autosave();
    expect(fakes.saveSession).toHaveBeenCalledWith(expect.objectContaining({ name: 'Holiday', width: 40, height: 30 }), 0);
  });
});

describe('layers and history', () => {
  it('adds, undoes and redoes, naming each step', async () => {
    await openPicture();
    await click('photo-layer-add');
    expect(layerNames()).toEqual(['Layer 2', 'Background']);
    expect(historySteps()).toEqual(['Open', 'New layer']);
    expect(byTestId('photo-undo').title).toBe('Undo New layer (Ctrl+Z)');

    key('z', { ctrlKey: true });
    await flush();
    expect(layerNames()).toEqual(['Background']);
    expect(allByTestId('photo-history-step')[1].classList.contains('undone')).toBe(true);
    key('z', { ctrlKey: true, shiftKey: true });
    await flush();
    expect(layerNames()).toEqual(['Layer 2', 'Background']);
    key('z', { ctrlKey: true });
    key('y', { ctrlKey: true });
    await flush();
    expect(layerNames()).toHaveLength(2);

    await click('photo-layer-down');
    expect(layerNames()).toEqual(['Background', 'Layer 2']);
    await click('photo-layer-merge');
    expect(byTestId('photo-layer-merge').disabled).toBe(true);
    await click('photo-layer-up');
    await click('photo-layer-merge');
    expect(layerNames()).toEqual(['Background']);
    expect(byTestId('photo-layer-delete').disabled).toBe(true);

    allByTestId('photo-history-step')[0].click();
    await flush();
    expect(editor.history.index).toBe(0);
  });

  it('hides a layer and changes its blend mode', async () => {
    await openPicture();
    await click('photo-layer-visible');
    expect(editor.state.doc.layers[0].visible).toBe(false);
    expect(byTestId('photo-layer-visible').getAttribute('aria-pressed')).toBe('false');
    const blend = byTestId('photo-layer-blend').querySelector('select') || byTestId('photo-layer-blend');
    blend.value = 'multiply';
    blend.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();
    expect(editor.state.doc.layers[0].blend).toBe('multiply');
  });
});

describe('tools', () => {
  it('are chosen by click or key, each showing its shortcut', async () => {
    await openPicture();
    expect(tool('crop').title).toBe('Crop (C)');
    expect(tool('crop').getAttribute('aria-keyshortcuts')).toBe('C');
    key('c');
    await flush();
    expect(editor.state.tool).toBe('crop');
    expect(tool('crop').getAttribute('aria-pressed')).toBe('true');
    expect(byTestId('photo-crop-apply')).not.toBeNull();
    tool('text').click();
    await flush();
    expect(editor.state.tool).toBe('text');
    expect(byTestId('photo-text-font')).not.toBeNull();
  });

  it('crop to the box and turn the picture, each one step', async () => {
    await openPicture('Holiday.png', { width: 400, height: 300 });
    editor.chooseTool('crop');
    editor.state.crop.box = { left: 50, top: 20, width: 200, height: 100 };
    await editor.applyCrop();
    expect([editor.state.doc.width, editor.state.doc.height]).toEqual([200, 100]);
    await click('photo-rotate-right');
    expect([editor.state.doc.width, editor.state.doc.height]).toEqual([100, 200]);
    expect(historySteps()).toEqual(['Open', 'Crop', 'Turn right']);
    key('z', { ctrlKey: true });
    await flush();
    expect([editor.state.doc.width, editor.state.doc.height]).toEqual([200, 100]);
  });

  it('try an adjustment live, then apply it as a step', async () => {
    await openPicture();
    const brightness = byTestId('photo-adjust-brightness');
    brightness.value = '40';
    brightness.dispatchEvent(new Event('input', { bubbles: true }));
    await flush();
    expect(editor.state.adjustments.brightness).toBe(40);
    expect(byTestId('photo-adjust-brightness-value').value).toBe('40');
    expect(historySteps()).toEqual(['Open']);
    await click('photo-adjust-apply');
    expect(historySteps()).toEqual(['Open', 'Adjustments']);
    expect(editor.state.adjustments.brightness).toBe(0);
  });

  it('list every shortcut in the help (?)', async () => {
    await openPicture();
    key('?');
    await flush();
    expect(byTestId('photo-shortcuts').hasAttribute('open')).toBe(true);
    const names = allByTestId('photo-shortcut-name').map((name) => name.textContent);
    expect(names).toContain('Crop');
    expect(names).toContain('Undo');
    const dialog = byTestId('photo-shortcuts'), grip = byTestId('photo-shortcuts-grip');
    expect(byTestId('photo-shortcuts-head').contains(grip)).toBe(true);
    dialog.getBoundingClientRect = () => ({ left: 200, top: 100, width: 500, height: 400, right: 700, bottom: 500, x: 200, y: 100 });
    grip.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    expect([dialog.style.left, dialog.style.top]).toEqual(['200px', '110px']); // (moved by its grip: utils/draggable.js)
  });
});

describe('export', () => {
  it('saves the picture in the format chosen through the download manager', async () => {
    await openPicture();
    await click('photo-export-save');
    expect(fakes.convertPicture).toHaveBeenCalledWith(expect.objectContaining({ width: 40, height: 30 }), 'Holiday', expect.objectContaining({ target: 'png' }));
    expect(fakes.downloadBlob).toHaveBeenCalledWith(expect.any(Blob), 'Holiday.png');
    expect(byTestId('photo-status-message').textContent).toBe('Saved Holiday.png');
  });

  it('scales the picture saved, and says what can’t be written', async () => {
    await openPicture();
    editor.state.export.scale = 50;
    editor.state.export.format = 'jpeg';
    await editor.savePicture();
    expect(fakes.convertPicture).toHaveBeenCalledWith(expect.objectContaining({ width: 20, height: 15 }), 'Holiday', expect.objectContaining({ target: 'jpeg', quality: 90 }));
    const avif = allByTestId('photo-export-format-option').find((option) => option.textContent === 'AVIF');
    expect(avif.disabled).toBe(true);
    expect(avif.title).toContain('AVIF');
  });
});

it('gives every element it makes a test id', async () => {
  await openPicture();
  key('?');
  await flush();
  const missing = [...document.body.querySelectorAll('*')].filter((element) => !element.dataset.testid && !element.closest('svg, select'));
  expect(missing.map((element) => element.outerHTML.slice(0, 80))).toEqual([]);
});
