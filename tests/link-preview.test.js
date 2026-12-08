import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MESSAGE } from '../utils/constants.js';
import '../utils/link-preview.js';

// link-preview.js is a classic content script (an IIFE, no imports): run its source in the jsdom window, after the
// rules (utils/link-preview.js, imported above, leaves them on globalThis).
const SOURCE = readFileSync(resolve(process.cwd(), 'link-preview.js'), 'utf8');
const load = () => new Function(SOURCE)();
const rules = globalThis.__tabazingLinkRules;
const PAGE = chrome.runtime.getURL('markup/peek.html');
const ORIGIN = `chrome-extension://${chrome.runtime.id}`;

// jsdom's events are untrusted (as a page's synthetic ones are) and isTrusted can't be redefined on them. So, for this
// file, listeners are wrapped: an event marked as real input reaches them through a view that reports isTrusted: true
// (and what jsdom's MouseEvent lacks: pointerId, isPrimary, dataTransfer). Everything else reaches them as is.
const trusted = new WeakMap();
const wrappers = new WeakMap();
const { addEventListener: add, removeEventListener: remove } = EventTarget.prototype;
const windowAdd = window.addEventListener, windowRemove = window.removeEventListener;
const asTrusted = (event, extras) => new Proxy(event, {
  get: (target, property) => (property === 'isTrusted' ? true : property in extras ? extras[property]
    : typeof target[property] === 'function' ? target[property].bind(target) : target[property]),
});
const wrap = (listener) => {
  if (typeof listener !== 'function') return listener;
  if (!wrappers.has(listener)) wrappers.set(listener, function (event) { return listener.call(this, trusted.has(event) ? asTrusted(event, trusted.get(event)) : event); });
  return wrappers.get(listener);
};
// jsdom has no Web Animations: what the panel asks of them, finishing on the next turn.
const animation = () => {
  const running = { cancel() {}, finish() {}, finished: Promise.resolve() };
  Object.defineProperty(running, 'onfinish', { set(callback) { setTimeout(() => callback(running), 0); } });
  return running;
};
beforeAll(() => {
  EventTarget.prototype.addEventListener = function (type, listener, options) { return add.call(this, type, wrap(listener), options); };
  EventTarget.prototype.removeEventListener = function (type, listener, options) { return remove.call(this, type, wrap(listener), options); };
  window.addEventListener = function (type, listener, options) { return windowAdd.call(this, type, wrap(listener), options); };
  window.removeEventListener = function (type, listener, options) { return windowRemove.call(this, type, wrap(listener), options); };
  Element.prototype.animate = animation;
  Element.prototype.getAnimations = () => [];
  // jsdom can't focus a frame in a shadow root (it has no window there): its panel takes the focus instead, as it would.
  HTMLIFrameElement.prototype.focus = function () {
    const box = this.parentNode && this.parentNode.closest('[data-testid="link-preview-box"]');
    if (box) { box.tabIndex = -1; box.focus(); }
  };
  for (const type of ['click', 'auxclick']) windowAdd.call(window, type, notePage);
});
afterAll(() => {
  for (const type of ['click', 'auxclick']) windowRemove.call(window, type, notePage);
  EventTarget.prototype.addEventListener = add;
  EventTarget.prototype.removeEventListener = remove;
  window.addEventListener = windowAdd;
  window.removeEventListener = windowRemove;
  delete Element.prototype.animate;
  delete Element.prototype.getAnimations;
  delete HTMLIFrameElement.prototype.focus;
});

// A link clicked would navigate (jsdom can't): the page's last listener notes whether the click came to it as is, and
// stops that. What fire() gives back for a click is how the page saw it.
const pageSaw = new WeakMap();
const notePage = (event) => { pageSaw.set(event, event.defaultPrevented); event.preventDefault(); };

function fire(target, type, init = {}, extras = {}, Kind = MouseEvent) {
  const event = new Kind(type, { bubbles: true, cancelable: true, composed: true, ...init });
  trusted.set(event, extras);
  target.dispatchEvent(event);
  return /click$/.test(type) ? { defaultPrevented: pageSaw.has(event) ? pageSaw.get(event) : event.defaultPrevented } : event;
}
const pointer = (target, type, init = {}) => fire(target, type, { button: 0, clientX: 200, clientY: 150, ...init }, { pointerId: 1, isPrimary: true });
const key = (type, init) => fire(window, type, init, {}, KeyboardEvent);
const settle = async () => { for (let i = 0; i < 4; i++) await new Promise((done) => setTimeout(done, 0)); };
const sent = () => chrome.runtime.sendMessage.mock.calls.map((call) => call[0]).filter((message) => message.type === MESSAGE.LINK_PREVIEW);
const handle = () => window.__tabazingLinkPreview;
const root = () => handle().test.root();
const find = (testid) => root() && root().querySelector(`[data-testid="${testid}"]`);
const host = () => document.querySelector('[data-testid="link-preview-host"]');
const isOpen = () => !!host() && host().style.display !== 'none';
const preferences = (prefs) => chrome.storage.local.set({ prefs });

let link;
function addLink(href = 'https://example.com/article') {
  const anchor = document.createElement('a');
  anchor.href = href;
  anchor.textContent = 'A link';
  anchor.dataset.testid = 'page-link';
  document.body.append(anchor);
  return anchor;
}
// The settings are read on first use (a pointer pressed anywhere), then the link can open.
async function ready(prefs = {}) {
  await preferences(prefs);
  load();
  pointer(document.body, 'pointerdown');
  await settle();
}
async function shiftClick(target = link) {
  pointer(target, 'pointerdown', { shiftKey: true });
  const event = pointer(target, 'click', { shiftKey: true });
  await settle();
  return event;
}

beforeEach(() => {
  chrome.runtime.sendMessage.mockImplementation(async (message) => {
    if (message.action === 'open') return { token: 'token-1', page: PAGE };
    if (message.action === 'warm') return { page: PAGE };
    return { ok: true };
  });
  link = addLink();
});
afterEach(() => {
  if (handle()) handle().cleanup();
  delete window.__tabazingLinkPreview;
  document.body.innerHTML = '';
  vi.useRealTimers();
});

describe('nothing happens until it is used', () => {
  it('loading reads nothing and adds nothing to the page; a second copy is a no-op', () => {
    const read = vi.spyOn(chrome.storage.local, 'get');
    load();
    const first = handle();
    load();
    expect(handle()).toBe(first);
    expect(read).not.toHaveBeenCalled();
    expect(host()).toBeNull();
  });

  it('a copy orphaned by an extension reload is replaced', () => {
    const orphan = { version: 1, alive: () => false, cleanup: vi.fn() };
    window.__tabazingLinkPreview = orphan;
    load();
    expect(orphan.cleanup).toHaveBeenCalled();
    expect(handle()).not.toBe(orphan);
    expect(handle().alive()).toBe(true);
  });
});

describe('triggers', () => {
  it('Shift+click opens the link in the panel, and the page never sees the click', async () => {
    await ready();
    const pageClick = vi.fn();
    link.addEventListener('click', pageClick);
    const event = await shiftClick();
    expect(event.defaultPrevented).toBe(true);
    expect(pageClick).not.toHaveBeenCalled();
    expect(sent()).toContainEqual({ type: MESSAGE.LINK_PREVIEW, action: 'open', url: 'https://example.com/article' });
    expect(isOpen()).toBe(true);
    expect(handle().test.current()).toMatchObject({ url: 'https://example.com/article', token: 'token-1' });
  });

  it('a plain click, an untrusted Shift+click, and links that go nowhere are the page’s', async () => {
    await ready();
    const plain = pointer(link, 'click');
    const synthetic = new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true });
    link.dispatchEvent(synthetic);
    const script = addLink('javascript:void 0');
    const mail = addLink('mailto:someone@example.com');
    const scripted = await shiftClick(script);
    const mailed = await shiftClick(mail);
    expect(plain.defaultPrevented).toBe(false);
    expect(pageSaw.get(synthetic)).toBe(false);
    expect(scripted.defaultPrevented).toBe(false);
    expect(mailed.defaultPrevented).toBe(false);
    expect(sent().filter((message) => message.action === 'open')).toEqual([]);
    expect(isOpen()).toBe(false);
  });

  it('follows the trigger chosen: Alt+click (then Shift+click is the page’s), a middle click', async () => {
    await ready({ linkPreviewTrigger: 'alt-click' });
    expect((await shiftClick()).defaultPrevented).toBe(false);
    pointer(link, 'pointerdown', { altKey: true });
    expect(pointer(link, 'click', { altKey: true }).defaultPrevented).toBe(true);
    await settle();
    expect(isOpen()).toBe(true);
    handle().test.close('test');
    await preferences({ linkPreviewTrigger: 'middle-click' });
    await settle();
    pointer(link, 'pointerdown', { button: 1 });
    expect(pointer(link, 'auxclick', { button: 1 }).defaultPrevented).toBe(true);
  });

  it('is off when turned off, and on the sites it is off on (this one: localhost)', async () => {
    await ready({ linkPreview: false });
    expect((await shiftClick()).defaultPrevented).toBe(false);
    handle().cleanup();
    delete window.__tabazingLinkPreview;
    await ready({ linkPreviewOffSites: ['localhost'] });
    expect((await shiftClick()).defaultPrevented).toBe(false);
    expect(isOpen()).toBe(false);
  });

  it('a change of settings counts at once', async () => {
    await ready();
    await preferences({ linkPreview: false });
    await settle();
    expect((await shiftClick()).defaultPrevented).toBe(false);
    await preferences({ linkPreview: true, linkPreviewTrigger: 'alt-click' });
    await settle();
    expect((await shiftClick()).defaultPrevented).toBe(false);
    expect(pointer(link, 'click', { altKey: true }).defaultPrevented).toBe(true);
  });

  it('a long press opens it (and the click that ends it is swallowed); moving cancels it', async () => {
    await ready({ linkPreviewTrigger: 'long-press' });
    vi.useFakeTimers();
    pointer(link, 'pointerdown');
    pointer(link, 'pointermove', { clientX: 230 });
    await vi.advanceTimersByTimeAsync(rules.LIMITS.LONG_PRESS_MILLISECONDS + 50);
    expect(isOpen()).toBe(false);
    pointer(link, 'pointerdown');
    pointer(link, 'pointermove', { clientX: 203 });
    await vi.advanceTimersByTimeAsync(rules.LIMITS.LONG_PRESS_MILLISECONDS);
    expect(isOpen()).toBe(true);
    expect(pointer(link, 'click').defaultPrevented).toBe(true);
    expect(pointer(link, 'click').defaultPrevented).toBe(false);
  });

  it('hovering: warms up first (the panel’s page loaded ahead, hidden), opens after the delay chosen', async () => {
    await ready({ linkPreviewTrigger: 'hover', linkPreviewHoverDelay: 300 });
    vi.useFakeTimers();
    pointer(link, 'mouseover');
    await vi.advanceTimersByTimeAsync(rules.LIMITS.WARM_MILLISECONDS);
    expect(sent()).toContainEqual({ type: MESSAGE.LINK_PREVIEW, action: 'warm' });
    const spare = find('link-preview-frame');
    expect(spare.src).toBe(PAGE);
    expect(spare.style.visibility).toBe('hidden');
    expect(isOpen()).toBe(false);
    await vi.advanceTimersByTimeAsync(300);
    expect(isOpen()).toBe(true);
    expect(root().querySelectorAll('[data-testid="link-preview-frame"]')).toHaveLength(1);
    expect(find('link-preview-frame')).toBe(spare);
  });

  it('hovering: leaving the link before the delay cancels it', async () => {
    await ready({ linkPreviewTrigger: 'hover', linkPreviewHoverDelay: 300 });
    vi.useFakeTimers();
    pointer(link, 'mouseover');
    pointer(link, 'mouseout', { relatedTarget: document.body });
    await vi.advanceTimersByTimeAsync(1000);
    expect(isOpen()).toBe(false);
  });

  it('Shift held over a link opens it (the "hover with Shift" trigger)', async () => {
    await ready({ linkPreviewTrigger: 'shift-hover' });
    vi.useFakeTimers();
    link.focus(); // (its blur, when the preview takes the focus, isn't the window's)
    pointer(link, 'mouseover');
    key('keydown', { key: 'Shift', shiftKey: true });
    await vi.advanceTimersByTimeAsync(rules.LIMITS.MODIFIER_HOVER_MILLISECONDS);
    expect(isOpen()).toBe(true);
    expect(key('keyup', { key: 'Shift' }).defaultPrevented).toBe(true);
  });

  it('a link dragged a little and let go of nowhere opens; dragged far, or dropped somewhere, it doesn’t', async () => {
    await ready({ linkPreviewTrigger: 'drag' });
    const drag = (distance, dropEffect) => {
      fire(link, 'dragstart', { screenX: 100, screenY: 100 });
      fire(link, 'dragend', { screenX: 100 + distance, screenY: 100 }, { dataTransfer: { dropEffect } });
    };
    drag(rules.LIMITS.DRAG_MAXIMUM + 50, 'none');
    drag(60, 'copy');
    await settle();
    expect(isOpen()).toBe(false);
    drag(60, 'none');
    await settle();
    expect(isOpen()).toBe(true);
  });
});

describe('the panel', () => {
  it('is a modal dialog in a closed shadow root, named after the site, placed as the settings say', async () => {
    await ready({ linkPreviewSize: 'small', linkPreviewPosition: 'center' });
    await shiftClick();
    expect(host().shadowRoot).toBeNull();
    const box = find('link-preview-box');
    expect(box.getAttribute('role')).toBe('dialog');
    expect(box.getAttribute('aria-modal')).toBe('true');
    expect(box.getAttribute('aria-label')).toBe('example.com');
    const rect = rules.placeRect({ size: 'small', position: 'center', viewport: { width: innerWidth, height: innerHeight }, point: { x: 200, y: 150 }, remembered: null });
    expect(box.style.width).toBe(`${rect.width}px`);
    expect(box.style.left).toBe(`${rect.x}px`);
    expect(root().querySelectorAll('[data-testid="link-preview-resize"]')).toHaveLength(8);
    expect(find('link-preview-frame').src).toBe(PAGE);
  });

  it('docked to a side: the full height of the window, at that side', async () => {
    await ready({ linkPreviewSize: 'medium', linkPreviewPosition: 'right' });
    await shiftClick();
    const box = find('link-preview-box');
    const rect = rules.placeRect({ size: 'medium', position: 'right', viewport: { width: innerWidth, height: innerHeight } });
    expect(box.style.left).toBe(`${rect.x}px`);
    expect(parseFloat(box.style.left) + parseFloat(box.style.width)).toBeGreaterThan(innerWidth / 2);
  });

  it('Esc closes it, tells the background, and gives the focus back to the link', async () => {
    await ready();
    link.focus();
    await shiftClick();
    expect(document.activeElement).toBe(host());
    const event = key('keydown', { key: 'Escape' });
    expect(event.defaultPrevented).toBe(true);
    expect(sent()).toContainEqual({ type: MESSAGE.LINK_PREVIEW, action: 'close', token: 'token-1' });
    expect(handle().test.current()).toBeNull();
    expect(document.activeElement).toBe(link);
    await settle();
    expect(isOpen()).toBe(false);
  });

  it('a click outside (on the backdrop) closes it; pinned, it stays and Esc is the page’s', async () => {
    await ready();
    await shiftClick();
    pointer(find('link-preview-backdrop'), 'pointerdown');
    expect(handle().test.current()).toBeNull();
    await shiftClick();
    handle().test.current().pinned = true;
    pointer(find('link-preview-backdrop'), 'pointerdown');
    expect(key('keydown', { key: 'Escape' }).defaultPrevented).toBe(false);
    expect(handle().test.current()).not.toBeNull();
  });

  it('keeps the focus: what the page would take goes back to the preview (pinned, the page may have it)', async () => {
    await ready();
    const input = document.createElement('input');
    input.dataset.testid = 'page-input';
    document.body.append(input);
    await shiftClick();
    input.focus();
    expect(document.activeElement).toBe(host());
    handle().test.current().pinned = true;
    input.focus();
    expect(document.activeElement).toBe(input);
  });

  it('a page that hides or covers the panel has it closed', async () => {
    await ready();
    await shiftClick();
    const wait = (milliseconds) => new Promise((done) => setTimeout(done, milliseconds));
    await wait(600);
    expect(handle().test.current()).not.toBeNull();
    host().style.opacity = '0.1';
    await wait(700);
    expect(handle().test.current()).toBeNull();
  });

  it('a refused preview (no token from the background) closes at once', async () => {
    chrome.runtime.sendMessage.mockImplementation(async () => null);
    await ready();
    await shiftClick();
    expect(handle().test.current()).toBeNull();
  });
});

describe('talking to the preview’s page', () => {
  // The frame loads: the token goes to the extension's origin only, with the private port.
  async function connected() {
    await ready();
    await shiftClick();
    const frame = find('link-preview-frame');
    const post = vi.fn();
    Object.defineProperty(frame, 'contentWindow', { value: { postMessage: post } }); // (jsdom gives a frame in a shadow root no window)
    frame.dispatchEvent(new Event('load'));
    expect(post).toHaveBeenCalledTimes(1);
    const [data, origin, [port]] = post.mock.calls[0];
    const heard = [];
    const MARK = 'test: all said';
    let marked = null;
    port.onmessage = (event) => { if (event.data === MARK) marked(); else heard.push(event.data); };
    // A message from the page, once the panel has acted on it and its answers (if any) are in `heard`. (No fixed pause: a
    // busy machine delivers messages late.) The mark goes out from the panel's end after its answers, so it comes after them.
    const say = async (message) => {
      const panelPort = handle().test.current().port;
      const onMessage = panelPort.onmessage;
      await new Promise((done) => {
        panelPort.onmessage = (event) => { panelPort.onmessage = onMessage; onMessage.call(panelPort, event); done(); };
        port.postMessage(message);
      });
      if (!handle().test.current()) return; // (closed: the panel's end is closed too)
      await new Promise((done) => { marked = done; panelPort.postMessage(MARK); });
    };
    return { data, origin, port, heard, box: find('link-preview-box'), say };
  }
  afterEach(() => { if (handle() && handle().test.current()) handle().test.close('test', true); });

  it('hands over the token, the address and the theme, addressed to the extension', async () => {
    const { data, origin, port } = await connected();
    expect(origin).toBe(ORIGIN);
    expect(data).toMatchObject({ 'tabazing-peek': 'connect', token: 'token-1', url: 'https://example.com/article', state: { pinned: false, maximized: false, backdrop: true } });
    expect(['light', 'dark']).toContain(data.theme);
    port.close();
  });

  it('ready: the page fades in and names the dialog; maximize and back; pin; close', async () => {
    const { say, box, heard, port } = await connected();
    await say({ type: 'ready', title: 'An article' });
    expect(box.getAttribute('aria-label')).toBe('An article');
    expect(find('link-preview-frame').style.opacity).toBe('1');
    const before = box.style.width;
    await say({ type: 'maximize' });
    expect(box.style.width).toBe(`${rules.maximizedRect({ width: innerWidth, height: innerHeight }).width}px`);
    expect(heard.at(-1)).toEqual({ type: 'state', state: { pinned: false, maximized: true, backdrop: true } });
    await say({ type: 'maximize' });
    expect(box.style.width).toBe(before);
    await say({ type: 'pin' });
    expect(handle().test.current().pinned).toBe(true);
    expect(find('link-preview-backdrop').style.pointerEvents).toBe('none');
    await say({ type: 'close' });
    expect(handle().test.current()).toBeNull();
    port.close();
  });

  it('moved by its header: the panel follows, and the place is remembered', async () => {
    const { say, box, port } = await connected();
    const start = { x: parseFloat(box.style.left), y: parseFloat(box.style.top) };
    await say({ type: 'drag', phase: 'start' });
    await say({ type: 'drag', phase: 'move', dx: -40, dy: -30 });
    await say({ type: 'drag', phase: 'end', moved: true });
    expect(parseFloat(box.style.left)).toBe(start.x - 40);
    expect(parseFloat(box.style.top)).toBe(start.y - 30);
    const { linkPreviewPlaces } = await chrome.storage.local.get('linkPreviewPlaces');
    expect(linkPreviewPlaces.all).toMatchObject({ x: start.x - 40, y: start.y - 30 });
    port.close();
  });
});

it('resized by an edge: the size follows the pointer, and is remembered', async () => {
  await ready();
  await shiftClick();
  const box = find('link-preview-box');
  const start = handle().test.current().rect;
  const edge = [...root().querySelectorAll('[data-testid="link-preview-resize"]')].find((element) => element.dataset.edge === 'left');
  pointer(edge, 'pointerdown', { clientX: 300 });
  pointer(edge, 'pointermove', { clientX: 260 });
  await settle();
  pointer(edge, 'pointerup', { clientX: 260 });
  const expected = rules.resizeRect(start, 'left', -40, 0, { width: innerWidth, height: innerHeight });
  expect(box.style.width).toBe(`${expected.width}px`);
  expect(box.style.left).toBe(`${expected.x}px`);
  await settle();
  const { linkPreviewPlaces } = await chrome.storage.local.get('linkPreviewPlaces');
  expect(linkPreviewPlaces.all.width).toBe(Math.round(expected.width));
});

describe('the background’s word (a subframe’s link, the menu, the palette)', () => {
  const show = (message) => new Promise((done) => chrome.runtime.onMessage._emit({ type: MESSAGE.LINK_PREVIEW_SHOW, ...message }, {}, done));

  it('shows the link given, with its token; closes it by token', async () => {
    load();
    expect(await show({ url: 'https://example.org/page', token: 'token-9', page: PAGE })).toEqual({ ok: true });
    await settle();
    expect(handle().test.current()).toMatchObject({ url: 'https://example.org/page', token: 'token-9' });
    expect(await show({ close: true, token: 'another' })).toEqual({ ok: true });
    expect(handle().test.current()).not.toBeNull();
    await show({ close: true, token: 'token-9' });
    expect(handle().test.current()).toBeNull();
  });

  it('refuses what can’t be previewed', async () => {
    load();
    expect(await show({ url: 'javascript:alert(1)', token: 'token-9', page: PAGE })).toEqual({ ok: false });
    expect(await show({ url: 'https://example.org/', page: PAGE })).toEqual({ ok: false });
    await settle();
    expect(handle().test.current()).toBeNull();
  });
});
