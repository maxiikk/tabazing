// utils/overlay-host.js: the switcher's overlay over a page, as background.js injects it into web pages and the
// New Tab page runs it itself. Run here in jsdom; elements are found by data-testid only.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { FRAME_MESSAGE } from '../../utils/constants.js';
import { overlayHost, removeOverlay } from '../../utils/overlay-host.js';

const queryTestId = (id, root = document) => root.querySelector(`[data-testid="${id}"]`);
beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] }); });
afterEach(() => {
  if (window.__tabazingOverlay) window.__tabazingOverlay.cleanup();
  document.querySelectorAll('[data-testid="overlay-frame"]').forEach((element) => element.remove());
  for (const propertyName of ['__tabazingOverlay', '__tabazingHotkey']) delete window[propertyName];
  delete document.hidden;
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe('self-contained', () => {
  // background.js hands these to chrome.scripting.executeScript, which sends only their source text.
  it('works rebuilt from its source alone (no imports, no outside variables)', () => {
    const host = new Function('return ' + overlayHost.toString().replace(/^export /, ''))();
    const remove = new Function('return ' + removeOverlay.toString())();
    host('chrome-extension://abc/markup/switcher.html', 'chrome-extension://abc', FRAME_MESSAGE, 'standby', null, false, 60000, 'Label');
    expect(queryTestId('overlay-frame')).not.toBeNull();
    remove();
    expect(queryTestId('overlay-frame')).toBeNull();
  });
  it('background.js uses this one', async () => {
    const background = await import('../../background.js');
    expect(background.overlayHost).toBe(overlayHost);
    expect(background.removeOverlay).toBe(removeOverlay);
  });
});

describe('overlayHost', () => {
  const SOURCE = 'chrome-extension://abc/markup/switcher.html';
  const ORIGIN = 'chrome-extension://abc';
  const host = (mode, token = null, hold = false, wait = false) => overlayHost(SOURCE, ORIGIN, FRAME_MESSAGE, mode, token, hold, 60000, 'Windowful tabs', wait);
  const frame = () => queryTestId('overlay-frame');
  const fromFrame = (data, source = frame().contentWindow) => window.dispatchEvent(new MessageEvent('message', { data, source }));
  const spyPost = () => vi.spyOn(frame().contentWindow, 'postMessage').mockImplementation(() => {});
  const shown = () => frame().style.opacity === '1' && frame().style.pointerEvents === 'auto';
  // A frame that has loaded (STANDBY) and drawn the tabs ahead (PREPARED).
  const prepared = () => { host('standby', 'stok'); fromFrame({ tabazing: FRAME_MESSAGE.STANDBY }); fromFrame({ tabazing: FRAME_MESSAGE.PREPARED }); };

  it('names the frame for screen readers with the label it is given', () => {
    overlayHost(SOURCE, ORIGIN, FRAME_MESSAGE, 'standby', null, false, 60000, 'Selector de pestañas Windowful tabs');
    expect(frame().getAttribute('aria-label')).toBe('Selector de pestañas Windowful tabs');
  });

  it('standby: an invisible, inert frame on the switcher page, the only element it adds', () => {
    const before = document.documentElement.children.length;
    host('standby');
    expect(document.documentElement.children.length).toBe(before + 1);
    expect(frame().src).toMatch(new RegExp('^' + SOURCE + '\\?standby=\\d+$'));
    expect(frame().inert).toBe(true);
    expect(frame().tabIndex).toBe(-1);
    expect(frame().getAttribute('aria-hidden')).toBe('true');
    expect(frame().style.pointerEvents).toBe('none');
    expect(window.__tabazingOverlay).toMatchObject({ ready: false, prepared: false, active: false });
  });

  it('standby: kept drawn (Chrome paints it ahead) but at no opacity, so it is not in the page\'s picture', () => {
    host('standby');
    expect(frame().style.opacity).toBe('0');
    expect(frame().style.visibility).not.toBe('hidden');
    expect(frame().style.display).toBe('block');
    expect(shown()).toBe(false);
  });

  it('a host left by an older Windowful tabs (before an update) is replaced', () => {
    const cleanup = vi.fn();
    window.__tabazingOverlay = { launch() {}, cleanup, frame: document.createElement('iframe') };
    document.documentElement.append(window.__tabazingOverlay.frame);
    host('standby');
    expect(cleanup).toHaveBeenCalled();
    expect(window.__tabazingOverlay.version).toBe(3);
  });

  it('standby again keeps the frame that is there', () => {
    host('standby');
    const firstFrame = frame();
    host('standby');
    expect(frame()).toBe(firstFrame);
    expect(document.querySelectorAll('[data-testid="overlay-frame"]')).toHaveLength(1);
  });

  it('launch: hands the token to the frame once it has loaded, addressed to the extension origin', () => {
    host('standby');
    const post = spyPost();
    host('launch', 'tok');
    expect(window.__tabazingOverlay.active).toBe(true);
    expect(frame().inert).toBe(false);
    expect(post).not.toHaveBeenCalled(); // not loaded yet
    fromFrame({ tabazing: FRAME_MESSAGE.STANDBY });
    expect(post).toHaveBeenCalledWith({ tabazing: FRAME_MESSAGE.LAUNCH, token: 'tok' }, ORIGIN);
    fromFrame({ tabazing: FRAME_MESSAGE.STANDBY });
    expect(post).toHaveBeenCalledTimes(1); // only once
  });

  it('standby with a token: the frame gets it (PREPARE) once loaded, to read and draw the tabs ahead; a frame loaded afresh gets it again', () => {
    host('standby', 'stok');
    const post = spyPost();
    expect(post).not.toHaveBeenCalled(); // not loaded yet
    fromFrame({ tabazing: FRAME_MESSAGE.STANDBY });
    expect(post).toHaveBeenCalledWith({ tabazing: FRAME_MESSAGE.PREPARE, token: 'stok' }, ORIGIN);
    host('standby', 'stok'); // the same again: nothing new
    expect(post).toHaveBeenCalledTimes(1);
    host('standby', 'newer'); // renewed: passed on at once
    expect(post).toHaveBeenLastCalledWith({ tabazing: FRAME_MESSAGE.PREPARE, token: 'newer' }, ORIGIN);
    fromFrame({ tabazing: FRAME_MESSAGE.STANDBY }); // (a fresh frame, after a close)
    expect(post).toHaveBeenCalledTimes(3);
    expect(post).toHaveBeenLastCalledWith({ tabazing: FRAME_MESSAGE.PREPARE, token: 'newer' }, ORIGIN);
  });

  it('standby without a token: no PREPARE', () => {
    host('standby');
    const post = spyPost();
    fromFrame({ tabazing: FRAME_MESSAGE.STANDBY });
    expect(post).not.toHaveBeenCalled();
  });

  it('a prepared frame that is ready gets the token straight away', () => {
    host('standby');
    const post = spyPost();
    fromFrame({ tabazing: FRAME_MESSAGE.STANDBY });
    host('launch', 'tok');
    expect(post).toHaveBeenCalledWith({ tabazing: FRAME_MESSAGE.LAUNCH, token: 'tok' }, ORIGIN);
  });

  it('a prepared frame is on screen in the launch call itself, with the keyboard', () => {
    prepared();
    expect(window.__tabazingOverlay.prepared).toBe(true);
    expect(shown()).toBe(false);
    host('launch', 'tok');
    expect(shown()).toBe(true);
    expect(frame().inert).toBe(false);
    expect(document.activeElement).toBe(frame());
  });

  // (Chrome: the frame of a page just loaded may still be loading its code: a key-up sent to it then is lost, and Alt+Q
  // tapped quickly left the switcher open, waiting for Alt to be let go)
  it('hold, a frame not prepared yet: the page keeps the keyboard (its key-up hears Alt let go) until the switcher shows', () => {
    const input = document.createElement('input');
    document.body.append(input);
    input.focus();
    host('launch', 'tok', true);
    expect(document.activeElement).toBe(input);
    fromFrame({ tabazing: FRAME_MESSAGE.READY });
    expect(document.activeElement).toBe(frame());
    fromFrame({ tabazing: FRAME_MESSAGE.CLOSE });
    host('launch', 'typed', false); // (Alt+E: what is typed goes to the switcher, which keeps it until it shows)
    expect(document.activeElement).toBe(frame());
    input.remove();
  });

  it('PREPARED without a launch shows nothing; one that comes during a launch shows it', () => {
    host('standby', 'stok');
    fromFrame({ tabazing: FRAME_MESSAGE.STANDBY });
    host('launch', 'tok');
    expect(shown()).toBe(false);
    fromFrame({ tabazing: FRAME_MESSAGE.PREPARED });
    expect(shown()).toBe(true);
  });

  it('while the page\'s screenshot is being taken, a prepared frame too waits for the switcher to show itself (READY)', () => {
    prepared();
    host('launch', 'tok', false, true);
    expect(shown()).toBe(false);
    fromFrame({ tabazing: FRAME_MESSAGE.PREPARED });
    expect(shown()).toBe(false);
    fromFrame({ tabazing: FRAME_MESSAGE.READY });
    expect(shown()).toBe(true);
  });

  it('a frame loaded afresh (after a close) is not prepared until it says so again', () => {
    prepared();
    host('launch', 'tok');
    fromFrame({ tabazing: FRAME_MESSAGE.CLOSE });
    expect(window.__tabazingOverlay.prepared).toBe(false);
    host('launch', 'next');
    expect(shown()).toBe(false);
  });

  it('a launch its frame has already closed (it was told of it straight, before this page ran it) is not shown', () => {
    prepared();
    const post = spyPost();
    fromFrame({ tabazing: FRAME_MESSAGE.CLOSE, token: 'tok' });
    host('launch', 'tok');
    expect(window.__tabazingOverlay.active).toBe(false);
    expect(shown()).toBe(false);
    expect(post).not.toHaveBeenCalledWith({ tabazing: FRAME_MESSAGE.LAUNCH, token: 'tok' }, ORIGIN);
    fromFrame({ tabazing: FRAME_MESSAGE.STANDBY });
    fromFrame({ tabazing: FRAME_MESSAGE.PREPARED });
    host('launch', 'next'); // (the next one is)
    expect(shown()).toBe(true);
  });

  it('shows and hides at once: no fade, and no effect on the frame', () => {
    host('launch', 'tok');
    fromFrame({ tabazing: FRAME_MESSAGE.READY });
    expect(frame().style.transition || 'none').toBe('none');
    expect(frame().style.backdropFilter || '').toBe('');
    expect(frame().style.filter || '').toBe('');
  });

  it('a frame that is not prepared stays invisible until the switcher says READY, then shows', () => {
    host('launch', 'tok');
    expect(shown()).toBe(false);
    fromFrame({ tabazing: FRAME_MESSAGE.READY });
    expect(shown()).toBe(true);
  });

  it('ignores messages from anything but its frame, and malformed ones', () => {
    host('launch', 'tok');
    fromFrame({ tabazing: FRAME_MESSAGE.READY }, window);
    fromFrame({ tabazing: 5 });
    fromFrame(null);
    expect(shown()).toBe(false);
  });

  it('READY without a launch does not show the standby frame', () => {
    host('standby');
    fromFrame({ tabazing: FRAME_MESSAGE.READY });
    expect(shown()).toBe(false);
  });

  it('CLOSE hides it, gives the page its focus back and prepares a fresh frame', () => {
    const input = document.createElement('input');
    document.body.append(input);
    input.focus();
    host('launch', 'tok');
    const originalSource = frame().src;
    fromFrame({ tabazing: FRAME_MESSAGE.READY });
    vi.advanceTimersByTime(5);
    fromFrame({ tabazing: FRAME_MESSAGE.CLOSE });
    expect(shown()).toBe(false);
    expect(frame().inert).toBe(true);
    expect(window.__tabazingOverlay.active).toBe(false);
    expect(document.activeElement).toBe(input);
    expect(frame().src).not.toBe(originalSource);
    input.remove();
  });

  it('a second launch while one is open replaces the host', () => {
    host('launch', 'a');
    const first = window.__tabazingOverlay;
    host('launch', 'b');
    expect(window.__tabazingOverlay).not.toBe(first);
    expect(document.querySelectorAll('[data-testid="overlay-frame"]')).toHaveLength(1);
  });

  it('a frame the page removed is rebuilt', () => {
    host('standby');
    frame().remove();
    host('standby');
    expect(frame()).not.toBeNull();
    expect(window.__tabazingOverlay.frame.isConnected).toBe(true);
  });

  it('hold: a quick tap already over is passed on at once to a prepared frame (which keeps it for its launch)', () => {
    window.__tabazingHotkey = { altState: () => 'up' };
    prepared();
    const post = spyPost();
    host('launch', 'tok', true);
    expect(post).toHaveBeenCalledWith({ tabazing: FRAME_MESSAGE.RELEASED }, ORIGIN);
  });

  it('hold: a quick tap already over is passed on once the switcher has drawn', () => {
    window.__tabazingHotkey = { altState: () => 'up' };
    host('launch', 'tok', true);
    const post = spyPost();
    fromFrame({ tabazing: FRAME_MESSAGE.READY });
    expect(post).toHaveBeenCalledWith({ tabazing: FRAME_MESSAGE.RELEASED }, ORIGIN);
  });

  it('hold: Alt still down, and a synthetic Alt key-up from the page, release nothing', () => {
    window.__tabazingHotkey = { altState: () => 'down' };
    host('launch', 'tok', true);
    const post = spyPost();
    fromFrame({ tabazing: FRAME_MESSAGE.READY });
    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt' }));
    expect(post).not.toHaveBeenCalledWith({ tabazing: FRAME_MESSAGE.RELEASED }, ORIGIN);
  });

  it('hold: Alt let go in an embedded frame (the background tells it, same token) is passed on as well', () => {
    window.__tabazingHotkey = { altState: () => 'unknown' };
    host('launch', 'tok', true);
    const post = spyPost();
    fromFrame({ tabazing: FRAME_MESSAGE.READY });
    expect(post).not.toHaveBeenCalledWith({ tabazing: FRAME_MESSAGE.RELEASED }, ORIGIN);
    host('released', 'other');
    expect(post).not.toHaveBeenCalledWith({ tabazing: FRAME_MESSAGE.RELEASED }, ORIGIN);
    host('released', 'tok');
    expect(post).toHaveBeenCalledWith({ tabazing: FRAME_MESSAGE.RELEASED }, ORIGIN);
  });

  it('once shown it tells the frame whether it is really what the page shows, with its token (for Firefox’s guard)', () => {
    host('launch', 'tok', false);
    const post = spyPost();
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    document.elementFromPoint = () => frame();
    frame().getBoundingClientRect = () => ({ left: 0, top: 0, right: innerWidth, bottom: innerHeight });
    fromFrame({ tabazing: FRAME_MESSAGE.READY });
    expect(post).toHaveBeenLastCalledWith({ tabazing: FRAME_MESSAGE.VISIBLE, token: 'tok', visible: true }, ORIGIN);
    document.elementFromPoint = () => document.body; // the page puts something over it
    vi.advanceTimersByTime(100);
    expect(post).toHaveBeenLastCalledWith({ tabazing: FRAME_MESSAGE.VISIBLE, token: 'tok', visible: false }, ORIGIN);
    document.elementFromPoint = () => frame();
    frame().style.setProperty('opacity', '0.5', 'important'); // ...or makes it see-through
    vi.advanceTimersByTime(100);
    expect(post).toHaveBeenLastCalledWith({ tabazing: FRAME_MESSAGE.VISIBLE, token: 'tok', visible: false }, ORIGIN);
    fromFrame({ tabazing: FRAME_MESSAGE.CLOSE });
    post.mockClear();
    vi.advanceTimersByTime(500);
    expect(post).not.toHaveBeenCalledWith(expect.objectContaining({ tabazing: FRAME_MESSAGE.VISIBLE }), ORIGIN); // closed: it stops
    delete document.visibilityState;
    delete document.elementFromPoint;
  });

  it('without hold nothing is released', () => {
    window.__tabazingHotkey = { altState: () => 'up' };
    host('launch', 'tok', false);
    const post = spyPost();
    fromFrame({ tabazing: FRAME_MESSAGE.READY });
    expect(post).not.toHaveBeenCalledWith({ tabazing: FRAME_MESSAGE.RELEASED }, ORIGIN);
  });

  it('a hidden tab closes the switcher, and drops the frame after a while', () => {
    let hidden = false;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    host('launch', 'tok');
    fromFrame({ tabazing: FRAME_MESSAGE.READY });
    hidden = true;
    document.dispatchEvent(new Event('visibilitychange'));
    expect(window.__tabazingOverlay.active).toBe(false);
    expect(shown()).toBe(false);
    vi.advanceTimersByTime(60000);
    expect(frame()).toBeNull();
    expect(window.__tabazingOverlay).toBeUndefined();
  });

  it('a tab shown again in time keeps its frame', () => {
    let hidden = true;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    host('standby');
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(30000);
    hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(60000);
    expect(frame()).not.toBeNull();
  });

  it('removeOverlay takes it all away and stops listening', () => {
    host('launch', 'tok');
    const overlay = window.__tabazingOverlay;
    removeOverlay();
    expect(frame()).toBeNull();
    expect(window.__tabazingOverlay).toBeUndefined();
    expect(overlay.active).toBe(false);
    expect(() => removeOverlay()).not.toThrow(); // nothing there
  });
});
