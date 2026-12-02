import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MESSAGE, KEY } from '../utils/constants.js';

// snippets.js is a classic content script (an IIFE, no imports): run its source in the jsdom window.
const SOURCE = readFileSync(resolve(process.cwd(), 'snippets.js'), 'utf8');
const load = () => new Function(SOURCE)();

// jsdom's events are untrusted and isTrusted can't be redefined on them: window's listeners are wrapped (for this file
// only), so an event marked as real reaches them through a view that says isTrusted: true (as in tests/hotkey.test.js).
const trusted = new WeakSet();
const wrappers = new WeakMap();
const { addEventListener: add, removeEventListener: remove } = window;
const asTrusted = (event) => new Proxy(event, {
  get: (target, property) => (property === 'isTrusted' ? true : typeof target[property] === 'function' ? target[property].bind(target) : target[property]),
});
const wrap = (listener) => {
  if (typeof listener !== 'function') return listener;
  if (!wrappers.has(listener)) wrappers.set(listener, (event) => listener(trusted.has(event) ? asTrusted(event) : event));
  return wrappers.get(listener);
};
const editableDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'isContentEditable');
beforeAll(() => {
  window.addEventListener = function (type, listener, options) { return add.call(this, type, wrap(listener), options); };
  window.removeEventListener = function (type, listener, options) { return remove.call(this, type, wrap(listener), options); };
  // (jsdom has no isContentEditable)
  Object.defineProperty(HTMLElement.prototype, 'isContentEditable', { configurable: true, get() { return !!this.closest('[contenteditable="true"], [contenteditable=""]'); } });
});
afterAll(() => {
  window.addEventListener = add;
  window.removeEventListener = remove;
  if (editableDescriptor) Object.defineProperty(HTMLElement.prototype, 'isContentEditable', editableDescriptor);
  else delete HTMLElement.prototype.isContentEditable;
});

const flush = () => new Promise((done) => setTimeout(done, 0));
const sent = () => chrome.runtime.sendMessage.mock.calls.map((call) => call[0]).filter((message) => message.type === MESSAGE.SNIPPET);
function fire(target, event, isTrusted = true) {
  if (isTrusted) trusted.add(event);
  target.dispatchEvent(event);
  return event;
}
const keydown = (target, init, isTrusted) => fire(target, new KeyboardEvent('keydown', { bubbles: true, cancelable: true, composed: true, ...init }), isTrusted);
// Type `text` at the end of a text field, as the browser would: the value changes, then an insertText input event.
function type(field, text, isTrusted = true) {
  keydown(field, { key: text.slice(-1) }, isTrusted);
  field.value += text;
  field.setSelectionRange(field.value.length, field.value.length);
  return fire(field, new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }), isTrusted);
}
async function keys(value) {
  await chrome.storage.local.set({ [KEY.SNIPPET_KEYS]: { abbreviations: [';addr', 'sig'], trigger: 'instant', sitesOff: [], ...value } });
}
function field(html = '<textarea></textarea>') {
  document.body.innerHTML = html;
  const element = document.body.firstElementChild;
  element.focus();
  return element;
}
// The first key press in a field reads the abbreviations: done before what a test types.
async function wake(element) {
  keydown(element, { key: 'Shift' });
  await flush();
}

beforeEach(() => load());
afterEach(() => {
  if (window.__windowfulSnippets) window.__windowfulSnippets.stop();
  document.body.innerHTML = '';
});

describe('snippets.js', () => {
  it('asks for the snippet as soon as an abbreviation is typed (instant)', async () => {
    await keys();
    const textarea = field();
    await wake(textarea);
    type(textarea, 'Send it to ;add');
    expect(sent()).toEqual([]);
    type(textarea, 'r');
    expect(sent()).toEqual([{ type: MESSAGE.SNIPPET, action: 'expand', abbreviation: ';addr', after: '' }]);
    expect(window.__windowfulSnippets.target()).toBe(textarea);
  });

  it('reads nothing until a key is pressed in a field, and hears the abbreviations change', async () => {
    const textarea = field();
    type(textarea, ';addr'); // (nothing known yet: the first press only reads them)
    await flush();
    expect(sent()).toEqual([]);
    await keys({ abbreviations: ['zz'] });
    type(textarea, ' zz');
    expect(sent().map((message) => message.abbreviation)).toEqual(['zz']);
  });

  it('expands at a Space, Tab or Enter when set to, keeping only the Space', async () => {
    await keys({ trigger: 'delimiter' });
    const input = field('<input type="text">');
    await wake(input);
    type(input, ';addr');
    expect(sent()).toEqual([]);
    const space = keydown(input, { key: ' ', code: 'Space' });
    expect(space.defaultPrevented).toBe(true);
    input.value = 'sig';
    const enter = keydown(input, { key: 'Enter', code: 'Enter' });
    expect(enter.defaultPrevented).toBe(true);
    expect(sent().map(({ abbreviation, after }) => [abbreviation, after])).toEqual([[';addr', ' '], ['sig', '']]);
    input.value = 'nothing';
    expect(keydown(input, { key: 'Tab', code: 'Tab' }).defaultPrevented).toBe(false);
  });

  it('expands a word abbreviation only as a word of its own', async () => {
    await keys();
    const textarea = field();
    await wake(textarea);
    type(textarea, 'design');
    expect(sent()).toEqual([]);
    type(textarea, ' sig');
    expect(sent().map((message) => message.abbreviation)).toEqual(['sig']);
  });

  it('never in password, card or read-only fields, nor on a site where it is off, nor from a page’s own events', async () => {
    await keys();
    for (const html of ['<input type="password">', '<input type="text" autocomplete="cc-number">', '<textarea readonly></textarea>', '<input type="checkbox">']) {
      const element = field(html);
      await wake(element);
      element.value = ';add';
      fire(element, new InputEvent('input', { bubbles: true, inputType: 'insertText', data: 'r' }));
    }
    const textarea = field();
    await wake(textarea);
    type(textarea, ';addr', false);
    await keys({ sitesOff: [location.hostname] });
    type(textarea, ' ;addr');
    expect(sent()).toEqual([]);
  });

  it('expands in a contenteditable', async () => {
    await keys();
    const editor = field('<div contenteditable="true"><p>Hello ;addr</p></div>');
    await wake(editor);
    const text = editor.querySelector('p').firstChild;
    getSelection().collapse(text, text.data.length);
    fire(editor, new InputEvent('input', { bubbles: true, inputType: 'insertText', data: 'r' }));
    expect(sent().map((message) => message.abbreviation)).toEqual([';addr']);
  });

  it('Alt+Shift+Space in a field asks for the picker', () => {
    const input = field('<input type="search">');
    const event = keydown(input, { key: ' ', code: 'Space', altKey: true, shiftKey: true });
    expect(event.defaultPrevented).toBe(true);
    expect(sent()).toEqual([{ type: MESSAGE.SNIPPET, action: 'picker' }]);
    keydown(document.body, { key: ' ', code: 'Space', altKey: true, shiftKey: true });
    expect(sent()).toHaveLength(1);
  });

  it('claims the focused field for the background, else nothing', () => {
    expect(window.__windowfulSnippets.claim()).toBe(null);
    const textarea = field();
    expect(window.__windowfulSnippets.claim()).toEqual({ at: expect.any(Number), focused: expect.any(Boolean) });
    expect(window.__windowfulSnippets.target()).toBe(textarea);
  });

  it('claims the field the switcher’s overlay covered', () => {
    const textarea = field();
    textarea.blur();
    window.__tabazingOverlay = { focusBefore: () => textarea };
    try {
      expect(window.__windowfulSnippets.claim()).not.toBe(null);
      expect(window.__windowfulSnippets.target()).toBe(textarea);
    } finally { delete window.__tabazingOverlay; }
  });

  it('a second copy is a no-op while the first is alive', async () => {
    const first = window.__windowfulSnippets;
    load();
    expect(window.__windowfulSnippets).toBe(first);
  });
});
