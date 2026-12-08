import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Blob as NodeBlob } from 'node:buffer';

// The batch image tools' page: images.js runs at import (top-level await) against its own markup. Its workers (measuring
// and writing the pictures with OffscreenCanvas) are stand-ins here that answer at once (with Node's Blob, which the ZIP can\n// stream: jsdom's can't); the downloads are recorded.
const fakes = vi.hoisted(() => ({ downloadBlob: null, getFiles: null, openPhotoEditor: null, made: [] }));
vi.mock('../utils/download-names.js', async (original) => ({ ...(await original()), downloadBlob: (...args) => fakes.downloadBlob(...args) }));
vi.mock('../utils/studio-handoff.js', () => ({ getFiles: (...args) => fakes.getFiles(...args), openPhotoEditor: (...args) => fakes.openPhotoEditor(...args) }));

const BODY = readFileSync(resolve(process.cwd(), 'markup/images.html'), 'utf8')
  .match(/<body[^>]*>([\s\S]*)<\/body>/)[1]
  .replace(/<script[\s\S]*?<\/script>/g, '');

const byTestId = (id, root = document) => root.querySelector(`[data-testid="${id}"]`);
const allByTestId = (id, root = document) => [...root.querySelectorAll(`[data-testid="${id}"]`)];
const settle = () => new Promise((done) => setTimeout(done, 40));
const key = (target, name, options = {}) => target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...options }));
const picture = (name, type = 'image/jpeg', size = 1000) => ({ blob: new Blob(['x'.repeat(size)], { type }), name, extension: type.split('/')[1].replace('jpeg', 'jpg') });

class FakeWorker {
  postMessage(message) {
    setTimeout(() => {
      if (message.type === 'measure') this.onmessage({ data: { id: message.id, width: 4000, height: 3000 } });
      else {
        fakes.made.push(message);
        const type = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' }[message.format];
        this.onmessage({ data: { id: message.id, blob: new NodeBlob(['made'], { type }), width: 2000, height: 1500 } });
      }
    }, 0);
  }
  terminate() {}
}

const added = [];
for (const target of [document, window]) {
  const add = target.addEventListener.bind(target);
  target.addEventListener = (...args) => { added.push([target, args]); add(...args); };
}

let images;
async function open(query = '') {
  for (const [target, args] of added.splice(0)) target.removeEventListener(...args);
  document.body.innerHTML = BODY;
  history.replaceState(null, '', `/markup/images.html${query}`);
  vi.resetModules();
  images = await import('../images.js');
  await settle();
}
async function openWith(files) {
  await open();
  images.addImages(files);
  await settle();
}

beforeEach(() => {
  globalThis.Worker = FakeWorker;
  globalThis.OffscreenCanvas = class {
    getContext() { return { fillRect() {} }; }
    async convertToBlob({ type }) { return new Blob(['x'], { type: type === 'image/avif' ? 'image/png' : type }); }
  };
  URL.createObjectURL ||= () => 'blob:image';
  URL.revokeObjectURL ||= () => {};
  fakes.made = [];
  fakes.downloadBlob = vi.fn(async () => 1);
  fakes.getFiles = vi.fn(async () => []);
  fakes.openPhotoEditor = vi.fn(async () => {});
});

describe('the image tools', () => {
  it('start on the drop page; pictures added show as cards, other files are refused', async () => {
    await open();
    expect(byTestId('images-start').hidden).toBe(false);
    expect(byTestId('images-editor').hidden).toBe(true);
    images.addImages([picture('Beach'), picture('Notes', 'text/plain'), picture('Logo', 'image/png')]);
    await settle();
    expect(byTestId('images-editor').hidden).toBe(false);
    expect(allByTestId('images-card').map((card) => byTestId('images-card-name', card).textContent)).toEqual(['Beach.jpg', 'Logo.png']);
    expect(byTestId('images-load-status').textContent).toContain('1');
    expect(byTestId('images-card-before').textContent).toContain('4000×3000');
    expect(byTestId('images-count').textContent).toContain('2');
  });

  it('opens the pictures the media downloader kept (?files=)', async () => {
    fakes.getFiles = vi.fn(async () => [{ ...picture('From the page'), site: 'example.com' }]);
    await open('?files=kept');
    expect(fakes.getFiles).toHaveBeenCalledWith('kept');
    expect(allByTestId('images-card')).toHaveLength(1);
    expect(images.state.items[0].site).toBe('example.com');
  });

  it('← → go between the cards, Home / End to the ends, Delete removes one and the next is focused', async () => {
    await openWith([picture('One'), picture('Two'), picture('Three')]);
    const cards = () => allByTestId('images-card');
    cards()[0].focus();
    key(cards()[0], 'ArrowRight');
    expect(document.activeElement).toBe(cards()[1]);
    key(cards()[1], 'End');
    expect(document.activeElement).toBe(cards()[2]);
    key(cards()[2], 'Home');
    expect(document.activeElement).toBe(cards()[0]);
    key(cards()[0], 'ArrowRight');
    key(cards()[1], 'Delete');
    expect(images.state.items.map((item) => item.name)).toEqual(['One', 'Three']);
    expect(document.activeElement).toBe(cards()[1]);
    byTestId('images-card-remove', cards()[0]).click();
    expect(images.state.items.map((item) => item.name)).toEqual(['Three']);
  });

  it('a card’s Edit (or E) opens that picture alone in the photo editor', async () => {
    await openWith([picture('One'), picture('Two')]);
    const cards = () => allByTestId('images-card');
    byTestId('images-card-edit', cards()[1]).click();
    expect(fakes.openPhotoEditor).toHaveBeenCalledWith(images.state.items[1].blob, { name: 'Two', extension: images.state.items[1].extension });
    cards()[0].focus();
    key(cards()[0], 'e');
    expect(fakes.openPhotoEditor).toHaveBeenLastCalledWith(images.state.items[0].blob, expect.objectContaining({ name: 'One' }));
    expect(images.state.items).toHaveLength(2);
  });

  it('the format and size chosen show on each card; the rename pattern’s new names show as they are typed', async () => {
    await openWith([picture('IMG_1', 'image/jpeg'), { ...picture('IMG_2'), site: 'example.com' }]);
    [...byTestId('images-format').querySelectorAll('[role="radio"]')].find((radio) => radio.dataset.value === 'webp').click();
    [...byTestId('images-resize').querySelectorAll('[role="radio"]')].find((radio) => radio.dataset.value === 'percent').click();
    expect(byTestId('images-card-after-text').textContent).toBe('\u20662000×1500\u2069 · WebP');
    const avif = [...byTestId('images-format').querySelectorAll('[role="radio"]')].find((radio) => radio.dataset.value === 'avif');
    expect(avif.getAttribute('aria-disabled') === 'true' || avif.disabled).toBe(true);

    const pattern = byTestId('images-pattern');
    pattern.value = 'holiday {n} {width}x{height}';
    pattern.dispatchEvent(new Event('input'));
    expect(allByTestId('images-rename-new').map((line) => line.textContent)).toEqual(['holiday 1 2000x1500.webp', 'holiday 2 2000x1500.webp']);
    pattern.value = '';
    pattern.setSelectionRange(0, 0);
    allByTestId('images-token').find((token) => token.textContent === '{site}').click();
    expect(images.settings.pattern).toBe('{site}');
    expect(allByTestId('images-rename-new').map((line) => line.textContent)).toEqual(['IMG_1.webp', 'example.com.webp']);
    const tokens = allByTestId('images-token');
    expect(tokens.filter((token) => token.tabIndex === 0)).toEqual([tokens[0]]);
    tokens[0].focus();
    key(tokens[0], 'ArrowRight');
    expect(document.activeElement).toBe(tokens[1]);
    key(tokens[1], 'End');
    expect(document.activeElement).toBe(tokens[tokens.length - 1]);
    expect(tokens.filter((token) => token.tabIndex === 0)).toEqual([tokens[tokens.length - 1]]);
  });

  it('saves one ZIP of the pictures written, their metadata left out; or each as its own file', async () => {
    await openWith([picture('One'), picture('Two')]);
    [...byTestId('images-format').querySelectorAll('[role="radio"]')].find((radio) => radio.dataset.value === 'png').click();
    expect(byTestId('images-save').textContent).toContain('2');
    await images.saveAll();
    expect(fakes.made.map((message) => [message.format, message.keep])).toEqual([['png', false], ['png', false]]);
    expect(fakes.downloadBlob).toHaveBeenCalledTimes(1);
    expect(fakes.downloadBlob.mock.calls[0][1]).toMatch(/\.zip$/);
    expect(byTestId('images-outcome').textContent).toContain('2');
    expect(byTestId('images-card-after').classList.contains('smaller')).toBe(true);

    [...byTestId('images-output').querySelectorAll('[role="radio"]')].find((radio) => radio.dataset.value === 'files').click();
    await images.saveAll();
    expect(fakes.downloadBlob.mock.calls.slice(1).map((call) => call[1])).toEqual(['One.png', 'Two.png']);
  });
});
