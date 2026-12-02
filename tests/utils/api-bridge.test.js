// utils/api-bridge.js: the switcher framed in a page in Firefox, which gets a content script's APIs only. Run here
// with a chrome.* like Firefox gives that frame (runtime, i18n, storage without its session area): the missing calls
// go through a port to the background, the events and its questions come back that way. Where the APIs are all
// there (Chrome, the rest of the tests) it changes nothing.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { BRIDGED_CALLS, BRIDGED_EVENTS } from '../../utils/api-bridge.js';

let saved, port, posted, listeners, disconnectListeners, storageListeners;
beforeEach(() => {
  saved = globalThis.chrome;
  posted = [];
  listeners = new Set();
  disconnectListeners = [];
  storageListeners = [];
  port = {
    name: null,
    postMessage: vi.fn((message) => posted.push(message)),
    onMessage: { addListener: (listener) => listeners.add(listener) },
    onDisconnect: { addListener: (listener) => disconnectListeners.push(listener) },
  };
  globalThis.chrome = {
    runtime: { id: 'tabazing@test', connect: vi.fn(({ name }) => { port.name = name; return port; }), onMessage: { addListener: vi.fn() }, getURL: (path = '') => `moz-extension://u/${path}` },
    i18n: { getUILanguage: () => 'en' },
    storage: { local: {}, onChanged: { addListener: (listener) => storageListeners.push(listener) } },
  };
  vi.resetModules();
});
afterEach(() => { globalThis.chrome = saved; vi.resetModules(); });
const fromBackground = (message) => listeners.forEach((listener) => listener(message));
// The port closes (Firefox stopped the background): what the bridge was told when it opened its latest one.
const portClosed = () => disconnectListeners.at(-1)();

describe('in a frame with a content script’s APIs', () => {
  it('puts the missing namespaces in place, and storage.session; opens its port at once', async () => {
    const bridge = await import('../../utils/api-bridge.js');
    for (const namespace of ['tabs', 'windows', 'tabGroups', 'sessions', 'history', 'bookmarks', 'scripting', 'commands', 'permissions', 'alarms']) expect(typeof chrome[namespace], namespace).toBe('object');
    expect(typeof chrome.tabs.query).toBe('function');
    expect(typeof chrome.tabs.onRemoved.addListener).toBe('function');
    expect(typeof chrome.storage.session.get).toBe('function');
    expect(chrome.runtime.connect).toHaveBeenCalledWith({ name: bridge.BRIDGE_PORT });
  });

  it('a call goes to the background with an id; its answer, or its error, comes back to it', async () => {
    await import('../../utils/api-bridge.js');
    const query = chrome.tabs.query({ active: true });
    const update = chrome.tabs.update(3, { active: true });
    expect(posted).toEqual([{ id: 1, call: 'tabs.query', args: [{ active: true }] }, { id: 2, call: 'tabs.update', args: [3, { active: true }] }]);
    fromBackground({ id: 2, error: 'No tab with id: 3.' });
    fromBackground({ id: 1, result: [{ id: 7 }] });
    await expect(query).resolves.toEqual([{ id: 7 }]);
    await expect(update).rejects.toThrow('No tab with id: 3.');
  });

  it('a function to run in a page goes by its name (a function can’t go by message)', async () => {
    await import('../../utils/api-bridge.js');
    function pageMediaAction() {}
    chrome.scripting.executeScript({ target: { tabId: 1 }, world: 'MAIN', func: pageMediaAction, args: ['pause'] });
    expect(posted[0]).toEqual({ id: 1, call: 'scripting.executeScript', args: [{ target: { tabId: 1 }, world: 'MAIN', func: 'pageMediaAction', args: ['pause'] }] });
  });

  it('the events it listens to come back by the port; storage changes of the session area too', async () => {
    const bridge = await import('../../utils/api-bridge.js');
    const removed = vi.fn(), changed = vi.fn();
    chrome.tabs.onRemoved.addListener(removed);
    bridge.onStorageChange(changed);
    fromBackground({ event: 'tabs.onRemoved', args: [5, { windowId: 1 }] });
    fromBackground({ event: 'storage.onChanged', args: [{ media: { newValue: {} } }, 'session'] });
    expect(removed).toHaveBeenCalledWith(5, { windowId: 1 });
    expect(changed).toHaveBeenCalledWith({ media: { newValue: {} } }, 'session');
    expect(storageListeners).toEqual([changed]); // (the local area it hears itself)
  });

  it('the background’s question ("are you open?") reaches what onBackgroundMessage was given; the first answer goes back', async () => {
    const bridge = await import('../../utils/api-bridge.js');
    bridge.onBackgroundMessage((message, sender, respond) => { if (message.type === 'tabazing:cycle' && sender.id === 'tabazing@test') respond({ ok: true }); });
    fromBackground({ question: 9, body: { type: 'tabazing:cycle', direction: 1 } });
    expect(posted).toContainEqual({ answer: 9, value: { ok: true } });
    bridge.onBackgroundMessage(() => {}); // (one that doesn't answer: the answer is still the first one)
    fromBackground({ question: 10, body: { type: 'other' } });
    expect(posted).toContainEqual({ answer: 10, value: null });
  });

  it('the background stopped (its port closed): the calls waiting fail, onBackgroundStopped’s listeners are told, the next call opens a port again', async () => {
    const bridge = await import('../../utils/api-bridge.js');
    const stopped = vi.fn();
    bridge.onBackgroundStopped(stopped);
    const answered = chrome.tabs.query({});
    fromBackground({ id: 1, result: [] }); // (it was there)
    await answered;
    const waiting = chrome.tabs.get(4);
    portClosed();
    await expect(waiting).rejects.toThrow('the background went away');
    expect(stopped).toHaveBeenCalledTimes(1);
    expect(chrome.runtime.connect).toHaveBeenCalledTimes(1);
    chrome.tabs.query({});
    expect(chrome.runtime.connect).toHaveBeenCalledTimes(2);
    expect(posted.at(-1)).toEqual({ id: 3, call: 'tabs.query', args: [{}] });
  });

  it('a port closed before the background ever answered on it (it isn’t there): nobody is told, so nothing reads again and again', async () => {
    const bridge = await import('../../utils/api-bridge.js');
    const stopped = vi.fn();
    bridge.onBackgroundStopped(stopped);
    chrome.tabs.query({}).catch(() => {});
    portClosed();
    expect(stopped).not.toHaveBeenCalled();
  });
});

describe('the lists', () => {
  // switcher.js and every module it imports (statically or not), by path: their source.
  function sources(entry) {
    const found = new Map();
    const visit = (path) => {
      if (found.has(path) || !path.endsWith('.js')) return;
      const text = readFileSync(path, 'utf8');
      found.set(path, text);
      for (const [, , relative] of text.matchAll(/(?:from |import\()(['"])(\.[^'"]+)\1/g)) visit(resolve(dirname(path), relative));
    };
    visit(resolve(process.cwd(), entry));
    return found;
  }
  // What a framed switcher has of its own (a content script's APIs), and what it never calls in Firefox.
  const OWN = /^(runtime|i18n|storage\.local|storage\.onChanged)\./;
  const NEVER_IN_FIREFOX = new Set(['extension.isAllowedFileSchemeAccess', 'extension.isAllowedIncognitoAccess']); // (fileLinksOpen: Firefox opens no file: link; privateWindowsSection: Chrome's only)

  it('every chrome.* call the switcher makes (and the modules it imports) is bridged, and every event it listens to; nothing else is', () => {
    const files = sources('switcher.js');
    expect(files.size).toBeGreaterThan(20);
    const calls = new Set(), events = new Set();
    for (const text of files.values()) {
      for (const [, path, method] of text.matchAll(/\bchrome\.((?:storage\.)?[a-zA-Z]+)\.([a-zA-Z]+)\(/g)) calls.add(`${path}.${method}`);
      for (const [, name] of text.matchAll(/\bchrome\.([a-zA-Z]+\.on[A-Z][a-zA-Z]+)\.addListener\(/g)) events.add(name);
    }
    const bridged = new Set(Object.entries(BRIDGED_CALLS).flatMap(([path, methods]) => methods.map((method) => `${path}.${method}`)));
    expect([...calls].filter((call) => !OWN.test(call) && !NEVER_IN_FIREFOX.has(call) && !bridged.has(call))).toEqual([]);
    expect([...bridged].filter((call) => !calls.has(call))).toEqual([]); // (the background makes no other call for a page)
    expect(calls).toContain('tabs.query'); // (the scan finds them)
    expect([...events].filter((name) => !OWN.test(name) && !BRIDGED_EVENTS.includes(name))).toEqual([]);
    expect(events).toContain('tabs.onRemoved');
  });
});

describe('where every API is there', () => {
  it('changes nothing and opens no port', async () => {
    globalThis.chrome = saved;
    const tabs = chrome.tabs;
    const connect = vi.fn();
    chrome.runtime.connect = connect;
    const bridge = await import('../../utils/api-bridge.js');
    bridge.onBackgroundStopped(() => {}); // (nothing to hear: no port)
    expect(chrome.tabs).toBe(tabs);
    expect(connect).not.toHaveBeenCalled();
    delete chrome.runtime.connect;
  });
});
