import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MESSAGE } from '../utils/constants.js';

// hotkey.js is a classic content script (an IIFE, no imports): run its source in the jsdom window.
const SOURCE = readFileSync(resolve(process.cwd(), 'hotkey.js'), 'utf8');
const load = () => new Function(SOURCE)();
const EXTENSION_ID = chrome.runtime.id;

// jsdom's events are untrusted, as a page's synthetic ones are, and isTrusted can't be redefined on them.
// So window's listeners are wrapped (for this file only): an event marked as a real key press reaches
// them through a view that reports isTrusted: true. Everything else reaches them as is.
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
beforeAll(() => {
  window.addEventListener = function (type, listener, options) { return add.call(this, type, wrap(listener), options); };
  window.removeEventListener = function (type, listener, options) { return remove.call(this, type, wrap(listener), options); };
});
afterAll(() => {
  window.addEventListener = add;
  window.removeEventListener = remove;
});

function key(type, init, isTrusted = true) {
  const event = new KeyboardEvent(type, { bubbles: true, cancelable: true, ...init });
  if (isTrusted) trusted.add(event);
  window.dispatchEvent(event);
  return event;
}
const press = (code, modifiers = {}, trusted) => key('keydown', { code, key: code.slice(3).toLowerCase(), altKey: true, ...modifiers }, trusted);
const sent = () => chrome.runtime.sendMessage.mock.calls.map((call) => call[0]);

function unload() {
  const hotkey = window.__tabazingHotkey;
  if (!hotkey) return;
  window.removeEventListener('keydown', hotkey.onKey, true);
  window.removeEventListener('keydown', hotkey.onAlt, true);
  window.removeEventListener('keyup', hotkey.onAlt, true);
  window.removeEventListener('blur', hotkey.onBlur, true);
  if (hotkey.onVisibility) document.removeEventListener('visibilitychange', hotkey.onVisibility);
  delete window.__tabazingHotkey;
}

beforeEach(() => load());
afterEach(() => {
  unload();
  chrome.runtime.id = EXTENSION_ID;
  vi.useRealTimers();
});

describe('hotkey.js', () => {
  it('Alt+Q / Alt+W hold-to-switch backwards / forwards; Alt+E opens and stays', () => {
    press('KeyQ');
    press('KeyW');
    press('KeyE');
    expect(sent()).toEqual([
      { type: MESSAGE.HOTKEY, direction: -1, hold: true },
      { type: MESSAGE.HOTKEY, direction: 1, hold: true },
      { type: MESSAGE.HOTKEY, direction: 0, hold: false },
    ]);
  });

  it('Shift turns the direction around (Alt+E has none)', () => {
    press('KeyQ', { shiftKey: true });
    press('KeyW', { shiftKey: true });
    press('KeyE', { shiftKey: true });
    expect(sent().map((message) => message.direction)).toEqual([1, -1, 0]);
  });

  it('takes the key from the page', () => {
    const seen = vi.fn();
    document.body.addEventListener('keydown', seen);
    const event = press('KeyQ');
    expect(event.defaultPrevented).toBe(true);
    expect(seen).not.toHaveBeenCalled();
    document.body.removeEventListener('keydown', seen);
  });

  it('Alt+R (Option+R on a Mac) asks for the command palette', () => {
    const event = press('KeyR');
    expect(sent()).toEqual([{ type: MESSAGE.HOTKEY, direction: 0, hold: false, palette: true }]);
    expect(event.defaultPrevented).toBe(true);
  });

  it('but not R without Alt, with other modifiers, repeats, or a page’s own (untrusted) events', () => {
    const pressR = (modifiers, trusted) => key('keydown', { code: 'KeyR', key: 'r', altKey: true, ...modifiers }, trusted);
    pressR({ altKey: false }); // plain R: typing
    pressR({ shiftKey: true });
    pressR({ ctrlKey: true });
    pressR({ metaKey: true });
    pressR({ repeat: true });
    const event = pressR({}, false);
    expect(sent()).toEqual([]);
    expect(event.defaultPrevented).toBe(false);
  });

  it('ignores events the page dispatches itself (untrusted)', () => {
    const event = press('KeyQ', {}, false);
    expect(event.isTrusted).toBe(false);
    expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it('ignores other keys, Ctrl/Meta combos, no Alt, and auto-repeat', () => {
    press('KeyT');
    press('KeyQ', { altKey: false });
    press('KeyQ', { ctrlKey: true });
    press('KeyQ', { metaKey: true });
    press('KeyQ', { repeat: true });
    key('keyup', { code: 'KeyQ', altKey: true });
    expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
  });

  it('retries once if the service worker was not listening yet', async () => {
    vi.useFakeTimers();
    chrome.runtime.sendMessage.mockRejectedValueOnce(new Error('Receiving end does not exist.'));
    press('KeyE');
    await vi.advanceTimersByTimeAsync(49);
    expect(chrome.runtime.sendMessage).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(sent()).toEqual([{ type: MESSAGE.HOTKEY, direction: 0, hold: false }, { type: MESSAGE.HOTKEY, direction: 0, hold: false }]);
  });

  it('a second failure is swallowed, and no retry once the extension is gone', async () => {
    vi.useFakeTimers();
    chrome.runtime.sendMessage.mockRejectedValue(new Error('nope'));
    press('KeyE');
    await vi.advanceTimersByTimeAsync(100);
    expect(chrome.runtime.sendMessage).toHaveBeenCalledTimes(2);

    chrome.runtime.sendMessage.mockClear();
    press('KeyE');
    chrome.runtime.id = undefined; // reloaded while the first try was in flight
    await vi.advanceTimersByTimeAsync(100);
    expect(chrome.runtime.sendMessage).toHaveBeenCalledTimes(1);
  });

  it('an orphaned copy (extension reloaded) sends nothing and unhooks itself', () => {
    const remove = vi.spyOn(window, 'removeEventListener');
    chrome.runtime.id = undefined;
    press('KeyQ');
    expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
    expect(remove).toHaveBeenCalledWith('keydown', window.__tabazingHotkey.onKey, true);
  });

  describe('Alt state', () => {
    const state = () => window.__tabazingHotkey.altState();

    it('is unknown until this frame sees Alt, then tracks it', () => {
      expect(state()).toBe('unknown');
      key('keydown', { key: 'Alt', code: 'AltLeft', altKey: true });
      expect(state()).toBe('down');
      key('keyup', { key: 'Alt', code: 'AltLeft' });
      expect(state()).toBe('up');
    });

    it('altSeen says what this frame saw of Alt, and when (the background asks every frame)', () => {
      expect(window.__tabazingHotkey.altSeen()).toEqual({ state: 'unknown', at: 0 });
      key('keydown', { key: 'Alt', code: 'AltLeft', altKey: true });
      key('keyup', { key: 'Alt', code: 'AltLeft' });
      expect(window.__tabazingHotkey.altSeen()).toEqual({ state: 'up', at: expect.any(Number) });
    });

    it('ignores untrusted Alt events', () => {
      key('keydown', { key: 'Alt', altKey: true }, false);
      expect(state()).toBe('unknown');
      expect(sent()).toEqual([]);
    });

    it('tells the background when Alt goes down (a shortcut may follow), once per press', () => {
      key('keydown', { key: 'Alt', code: 'AltLeft', altKey: true });
      key('keydown', { key: 'Alt', code: 'AltLeft', altKey: true, repeat: true }); // held: auto-repeat
      key('keyup', { key: 'Alt', code: 'AltLeft' });
      expect(sent()).toEqual([{ type: MESSAGE.ALT_DOWN }]);
      key('keydown', { key: 'Alt', code: 'AltRight', altKey: true });
      expect(sent()).toEqual([{ type: MESSAGE.ALT_DOWN }, { type: MESSAGE.ALT_DOWN }]);
    });

    it('an orphaned copy (extension reloaded) does not', () => {
      chrome.runtime.id = undefined;
      key('keydown', { key: 'Alt', altKey: true });
      expect(sent()).toEqual([]);
    });

    it('goes back to unknown after 10 s, or when the window loses focus', () => {
      vi.useFakeTimers();
      key('keydown', { key: 'Alt', altKey: true });
      vi.advanceTimersByTime(10000);
      expect(state()).toBe('down');
      vi.advanceTimersByTime(1);
      expect(state()).toBe('unknown');

      key('keydown', { key: 'Alt', altKey: true });
      window.dispatchEvent(new Event('blur'));
      expect(state()).toBe('unknown');
    });
  });

  describe('idempotence', () => {
    it('a second injection is a no-op while the first copy is alive', () => {
      const first = window.__tabazingHotkey;
      load();
      expect(window.__tabazingHotkey).toBe(first);
      press('KeyQ');
      expect(chrome.runtime.sendMessage).toHaveBeenCalledTimes(1);
    });

    it('replaces an orphaned copy and removes its listeners', () => {
      const old = window.__tabazingHotkey;
      chrome.runtime.id = undefined; // the extension was reloaded: the old copy is orphaned
      const remove = vi.spyOn(window, 'removeEventListener');
      load();
      const now = window.__tabazingHotkey;
      expect(now).not.toBe(old);
      expect(remove).toHaveBeenCalledWith('keydown', old.onKey, true);
      expect(remove).toHaveBeenCalledWith('keydown', old.onAlt, true);
      expect(remove).toHaveBeenCalledWith('keyup', old.onAlt, true);
      expect(remove).toHaveBeenCalledWith('blur', old.onBlur, true);

      // Both copies share this `chrome`, so bring it back: had the old listeners stayed, this would send twice.
      chrome.runtime.id = EXTENSION_ID;
      press('KeyQ');
      expect(chrome.runtime.sendMessage).toHaveBeenCalledTimes(1);
    });

    it('an orphan from an older version without the Alt tracker is replaced too', () => {
      const onKey = vi.fn();
      window.addEventListener('keydown', onKey, true);
      unload();
      window.__tabazingHotkey = { alive: () => false, onKey };
      load();
      press('KeyQ');
      expect(onKey).not.toHaveBeenCalled();
      expect(chrome.runtime.sendMessage).toHaveBeenCalledTimes(1);
    });
  });
});

describe('searching inside pages: the text the page shows', () => {
  const texts = () => sent().filter((message) => message.type === MESSAGE.PAGE_TEXT).map((message) => message.text);
  const leave = () => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); };
  afterEach(() => { delete document.visibilityState; document.body.innerHTML = ''; });

  it('is sent a moment after loading, and again as you leave the tab, only when it changed; never scripts or fields', async () => {
    unload();
    document.body.innerHTML = '<h1>Build 901</h1><p>The retry\n   policy</p><script>var secret = 1;</script><textarea>typed in</textarea>';
    vi.useFakeTimers();
    load();
    await vi.advanceTimersByTimeAsync(5000);
    expect(texts()).toEqual(['Build 901 The retry policy']);
    leave();
    await vi.advanceTimersByTimeAsync(5000);
    expect(texts()).toHaveLength(1); // (the same text: not sent again)
    document.body.append(Object.assign(document.createElement('p'), { textContent: 'A new comment' }));
    leave();
    await vi.advanceTimersByTimeAsync(5000);
    expect(texts()[1]).toBe('Build 901 The retry policy A new comment');
  });

  it('stops for good when the background says it isn’t wanted (Settings -> Search inside pages is off)', async () => {
    unload();
    document.body.innerHTML = '<p>first</p>';
    chrome.runtime.sendMessage.mockResolvedValue({ more: false });
    vi.useFakeTimers();
    load();
    await vi.advanceTimersByTimeAsync(5000);
    document.body.innerHTML = '<p>second</p>';
    leave();
    await vi.advanceTimersByTimeAsync(5000);
    expect(texts()).toEqual(['first']);
  });
});

describe('shortcuts on web pages (Alt+Shift with a letter or a digit)', () => {
  const pageKeys = () => sent().filter((message) => message.type === MESSAGE.PAGE_KEY);
  it('each one asks the background, and the key is the page’s no more', () => {
    for (const [code, action] of [['KeyS', 'star'], ['KeyZ', 'last'], ['KeyF', 'site'], ['KeyP', 'pin'], ['KeyM', 'mute'], ['KeyD', 'duplicate']]) {
      const event = press(code, { shiftKey: true });
      expect(event.defaultPrevented, code).toBe(true);
      expect(pageKeys().at(-1)).toEqual({ type: MESSAGE.PAGE_KEY, action });
    }
  });
  it('a digit only when a workspace has it (0 while there is one); the others stay the page’s', async () => {
    await chrome.storage.local.set({ workspaces: { list: [{ id: 'shop', name: 'Shop', key: 3 }], current: null } });
    key('keydown', { key: 'Alt', code: 'AltLeft', altKey: true }); // (read as Alt goes down)
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(press('Digit3', { shiftKey: true }).defaultPrevented).toBe(true);
    expect(pageKeys().at(-1)).toEqual({ type: MESSAGE.PAGE_KEY, action: 'workspace', key: 3 });
    expect(press('Digit0', { shiftKey: true }).defaultPrevented).toBe(true);
    expect(press('Digit5', { shiftKey: true }).defaultPrevented).toBe(false);
    expect(pageKeys().map((message) => message.key)).toEqual([3, 0]);
  });
  it('not while typing in a field or an editor: Option+Shift types characters there on a Mac', () => {
    const field = document.createElement('input');
    document.body.append(field);
    const event = new KeyboardEvent('keydown', { code: 'KeyS', key: 'Í', altKey: true, shiftKey: true, bubbles: true, cancelable: true });
    trusted.add(event);
    field.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(pageKeys()).toEqual([]);
    field.remove();
  });
  it('C: the link the background makes is copied here, and the background is told it was', async () => {
    chrome.runtime.sendMessage.mockImplementation(async (message) => (message.type === MESSAGE.PAGE_KEY && message.action === 'copy' ? { copy: '[Page](https://a.example/)' } : undefined));
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    press('KeyC', { shiftKey: true });
    await vi.waitFor(() => expect(pageKeys().some((message) => message.action === 'copied')).toBe(true));
    expect(writeText).toHaveBeenCalledWith('[Page](https://a.example/)');
    expect(pageKeys().at(-1)).toEqual({ type: MESSAGE.PAGE_KEY, action: 'copied', ok: true });
  });
  it('turned off in Settings: the keys are the page’s own', async () => {
    await chrome.storage.local.set({ prefs: { pageKeys: false } });
    key('keydown', { key: 'Alt', code: 'AltLeft', altKey: true }); // (Settings are read when Alt first goes down)
    await vi.waitFor(() => expect(chrome.storage.local.get).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));
    const event = press('KeyS', { shiftKey: true });
    expect(event.defaultPrevented).toBe(false);
    expect(pageKeys()).toEqual([]);
  });
  it('the background’s note shows at the bottom of the top frame, in its own shadow root, and goes', async () => {
    vi.useFakeTimers();
    chrome.runtime.onMessage._emit({ type: MESSAGE.PAGE_TOAST, text: 'Starred', dir: 'ltr', lang: 'en' }, { id: chrome.runtime.id });
    const host = document.getElementById('windowful-tabs-toast');
    expect(host).not.toBe(null);
    expect(host.shadowRoot).toBe(null); // (closed: the page can't reach into it)
    chrome.runtime.onMessage._emit({ type: MESSAGE.PAGE_TOAST, text: 'x' }, { id: 'another-extension' });
    expect(document.querySelectorAll('#windowful-tabs-toast')).toHaveLength(1);
    vi.advanceTimersByTime(100);
    expect(host.isConnected).toBe(true);
    vi.advanceTimersByTime(8000);
    expect(document.getElementById('windowful-tabs-toast')).toBe(null);
  });
});

describe('searching inside pages: what is typed in an editor is not read', () => {
  it('leaves out the text of contenteditable editors (a draft, a comment being written)', async () => {
    unload();
    document.body.innerHTML = '<p>Visible text</p><div contenteditable="true">my private draft</div>';
    vi.useFakeTimers();
    load();
    await vi.advanceTimersByTimeAsync(5000);
    expect(sent().filter((message) => message.type === MESSAGE.PAGE_TEXT).map((message) => message.text)).toEqual(['Visible text']);
    document.body.innerHTML = '';
  });
});
