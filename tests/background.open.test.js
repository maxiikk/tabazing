// background.js: opening the switcher (shortcuts, toolbar icon, overlay vs popup window, watchdog).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { MESSAGE, KEY, LIMITS, FRAME_MESSAGE, PREVIEW_PREFIX } from '../utils/constants.js';
import { environment, flush, freshWorker, seed, launch, fromSwitcherPage, fromPage, send } from './helpers/background.js';

freshWorker();
const background = () => environment.background;
const launchInjections = () => chrome.scripting.executeScript.mock.calls.filter(([options]) => options.func === background().overlayHost && options.args[3] === 'launch');
// What the worker sent of one type (to the switcher: runtime messages).
const sent = (type) => chrome.runtime.sendMessage.mock.calls.map(([message]) => message).filter((message) => message.type === type);
const cycleCalls = () => sent(MESSAGE.CYCLE);
// The switcher of the last launch says it closed: the worker then knows none is open.
const closeSwitcher = (reason = 'switch') => send({ type: MESSAGE.CLOSED, reason, launch: launch().token }, fromSwitcherPage());
// Whether the worker went on to keep a screenshot (shrinking it fails here: jsdom decodes no images, which it notes).
const keptScreenshot = () => (chrome.storage.session._data.get(KEY.CAPTURE_DIAGNOSIS) || {}).message === 'could not shrink the screenshot';
// Chrome's next screenshot takes this long.
const slowScreenshot = (milliseconds) => chrome.tabs.captureVisibleTab.mockImplementationOnce(() => new Promise((resolve) => setTimeout(() => resolve('data:image/jpeg;base64,AAAA'), milliseconds)));

describe('constants', () => {
  it('points at the switcher page and the real extension origin', () => {
    expect(background().SWITCHER_URL).toBe(`chrome-extension://${chrome.runtime.id}/markup/switcher.html`);
    expect(background().EXTENSION_REAL_ORIGIN).toBe(`chrome-extension://${chrome.runtime.id}`);
  });
  it('INJECTABLE: web and file pages only', () => {
    for (const url of ['http://a.com/', 'https://a.com/', 'file:///C:/x.html']) expect(background().INJECTABLE.test(url)).toBe(true);
    for (const url of ['chrome://newtab/', 'chrome-extension://x/y', 'about:blank', 'edge://settings', '']) expect(background().INJECTABLE.test(url)).toBe(false);
  });
});

describe('commands and the toolbar icon', () => {
  it.each([
    ['open-switcher', -1, true],
    ['open-switcher-reverse', 1, true],
    ['open-switcher-stay', 0, false],
  ])('%s moves %i, hold %s', async (command, direction, hold) => {
    const { tab, w: chromeWindow } = seed();
    chrome.commands.onCommand._emit(command, tab);
    await flush();
    expect(cycleCalls()).toEqual([{ type: MESSAGE.CYCLE, direction, hold }]);
    expect(launch().context).toEqual({ sourceTab: tab.id, window: chromeWindow.id, direction, via: 'key', hold, state: 'normal', mode: 'overlay', shot: true, shotBy: expect.any(Number) });
  });

  it('open-palette (Alt+R) opens on the current tab, to stay, straight into the command palette', async () => {
    const { tab, w: chromeWindow } = seed();
    chrome.commands.onCommand._emit('open-palette', tab);
    await flush();
    expect(cycleCalls()).toEqual([{ type: MESSAGE.CYCLE, direction: 0, hold: false, palette: true }]);
    expect(launch().context).toEqual({ sourceTab: tab.id, window: chromeWindow.id, direction: 0, via: 'key', hold: false, state: 'normal', mode: 'overlay', palette: true, shot: true, shotBy: expect.any(Number) });
  });

  it('a switcher already open is asked to show its palette', async () => {
    const { tab } = seed();
    chrome.runtime.sendMessage.mockResolvedValue({ ok: true });
    chrome.commands.onCommand._emit('open-palette', tab);
    await flush();
    expect(cycleCalls()).toEqual([{ type: MESSAGE.CYCLE, direction: 0, hold: false, palette: true }]);
    expect(launch()).toBeUndefined();
  });

  it('a launch can ask to show something at once ("What’s new", Settings: the toolbar button’s menu)', async () => {
    const { tab, w: chromeWindow } = seed();
    background().trigger(0, tab, 'icon', false, false, '', 'whats-new');
    await flush();
    expect(cycleCalls()).toEqual([{ type: MESSAGE.CYCLE, direction: 0, hold: false, show: 'whats-new' }]);
    expect(launch().context).toEqual({ sourceTab: tab.id, window: chromeWindow.id, direction: 0, via: 'icon', hold: false, state: 'normal', mode: 'overlay', show: 'whats-new', shot: true, shotBy: expect.any(Number) });
  });

  it('a switcher already open is asked to show it instead', async () => {
    const { tab } = seed();
    chrome.runtime.sendMessage.mockResolvedValue({ ok: true });
    background().trigger(0, tab, 'icon', false, false, '', 'settings');
    await flush();
    expect(cycleCalls()).toEqual([{ type: MESSAGE.CYCLE, direction: 0, hold: false, show: 'settings' }]);
    expect(launch()).toBeUndefined();
  });

  it('the palette opens in the popup window too, where the page can’t host it', async () => {
    const { tab } = seed('chrome://settings/');
    chrome.commands.onCommand._emit('open-palette', tab);
    await flush();
    expect(launch().context).toMatchObject({ mode: 'window', palette: true });
    expect(chrome.windows.create).toHaveBeenCalledWith(expect.objectContaining({ type: 'popup' }));
  });

  it('the manifest declares the command with Alt+R (Option+R on a Mac), eight commands in all, four of them with a key (the most Chrome allows); picture in picture and inserting a snippet without one', () => {
    const { commands } = chrome.runtime.getManifest();
    expect(Object.keys(commands)).toHaveLength(8);
    expect(Object.values(commands).filter((command) => command.suggested_key)).toHaveLength(4);
    expect(commands['insert-snippet']).toEqual({ description: '__MSG_commandSnippet__' });
    expect(commands['open-palette']).toEqual({ description: '__MSG_commandPalette__', suggested_key: { default: 'Alt+R', mac: 'Alt+R' } });
    expect(commands['toggle-picture-in-picture']).toEqual({ description: '__MSG_commandPictureInPicture__' });
  });

  it('ignores unknown commands', async () => {
    chrome.commands.onCommand._emit('something-else', seed().tab);
    await flush();
    expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
  });

  it('the icon opens to stay, forward, via "icon"', async () => {
    const { tab } = seed();
    chrome.action.onClicked._emit(tab);
    await flush();
    expect(cycleCalls()).toEqual([{ type: MESSAGE.CYCLE, direction: 1, hold: false }]);
    expect(launch().context).toMatchObject({ via: 'icon', direction: 1, hold: false });
  });
});

describe('trigger', () => {
  it('drops a second press within 120 ms (shortcut + in-page listener see the same press)', async () => {
    const { tab } = seed();
    background().trigger(1, tab);
    background().trigger(1, tab);
    vi.advanceTimersByTime(119);
    background().trigger(1, tab);
    await flush();
    expect(cycleCalls()).toHaveLength(1);
    expect(background().lastTrigger).toBe(Date.now() - 119);
  });

  it('accepts a press after 120 ms', async () => {
    const { tab } = seed();
    chrome.runtime.sendMessage.mockResolvedValue({ ok: true }); // a switcher is open: only moves
    background().trigger(1, tab);
    vi.advanceTimersByTime(120);
    background().trigger(-1, tab);
    await flush();
    expect(cycleCalls().map((message) => message.direction)).toEqual([1, -1]);
  });

  it('a clock set back does not block the shortcut until it catches up', async () => {
    const { tab } = seed();
    chrome.runtime.sendMessage.mockResolvedValue({ ok: true }); // a switcher is open: only moves
    background().trigger(1, tab);
    vi.setSystemTime(Date.now() - 3600 * 1000);
    background().trigger(-1, tab);
    await flush();
    expect(cycleCalls().map((message) => message.direction)).toEqual([1, -1]);
  });

  it('logs instead of throwing when opening fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    seed();
    chrome.tabs.query.mockRejectedValueOnce(new Error('boom'));
    background().trigger(1, null);
    await flush();
    expect(warn).toHaveBeenCalledWith('[Windowful tabs] could not open the switcher:', 'boom');
  });
});

describe('openSwitcher', () => {
  it('only moves the selection of a switcher that is already open', async () => {
    const { tab } = seed();
    chrome.runtime.sendMessage.mockResolvedValueOnce({ ok: true });
    await background().openSwitcher(-1, tab, 'key', true);
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: MESSAGE.CYCLE, direction: -1, hold: true });
    expect(launch()).toBeUndefined();
    expect(chrome.scripting.executeScript).not.toHaveBeenCalled();
    expect(background().opening).toBeNull();
  });

  it('carries on when no switcher answers (sendMessage rejects)', async () => {
    const { tab } = seed();
    chrome.runtime.sendMessage.mockRejectedValueOnce(new Error('Receiving end does not exist.'));
    await background().openSwitcher(1, tab);
    expect(launch()).toBeDefined();
  });

  it('injects the overlay into a web page, with a launch token for it', async () => {
    const { tab, w: chromeWindow } = seed('https://example.com/a');
    await background().openSwitcher(-1, tab, 'key', true);
    const launchDetails = launch();
    expect(launchDetails.context).toEqual({ sourceTab: tab.id, window: chromeWindow.id, direction: -1, via: 'key', hold: true, state: 'normal', mode: 'overlay', shot: true, shotBy: expect.any(Number) });
    // The tab's prepared frame is told straight, with the same launch (it does not wait for its page).
    expect(sent(MESSAGE.LAUNCH)).toEqual([{ type: MESSAGE.LAUNCH, tabId: tab.id, launch: launchDetails.token, context: launchDetails.context }]);
    expect(chrome.scripting.executeScript).toHaveBeenCalledWith({
      target: { tabId: tab.id }, func: background().overlayHost,
      args: [background().SWITCHER_URL, background().EXTENSION_REAL_ORIGIN, FRAME_MESSAGE, 'launch', launchDetails.token, true, LIMITS.STANDBY_DROP_MILLISECONDS, 'Windowful tabs tab switcher', true], // (its screenshot is being taken)
      injectImmediately: true,
    });
    expect(chrome.storage.session._data.get(KEY.OVERLAY)).toMatchObject({ tabId: tab.id });
    expect(chrome.storage.session._data.get(KEY.LAST_OPEN)).toBe(Date.now());
    expect(background().overlayOpen).toMatchObject({ tabId: tab.id, context: expect.objectContaining({ direction: -1 }) });
    expect(background().watchdog).toMatchObject({ token: launchDetails.token });
    expect(background().opening).toMatchObject({ extra: 0 });
    expect(chrome.windows.create).not.toHaveBeenCalled();
  });

  it('opens a popup window over pages extensions cannot touch', async () => {
    const { tab, w: chromeWindow } = seed('chrome://settings/');
    await background().openSwitcher(1, tab, 'icon');
    const launchDetails = launch();
    expect(launchDetails.context).toEqual({ sourceTab: tab.id, window: chromeWindow.id, direction: 1, via: 'icon', hold: false, state: 'normal', mode: 'window' });
    expect(chrome.scripting.executeScript).not.toHaveBeenCalled();
    expect(chrome.windows.create).toHaveBeenCalledWith({
      url: background().SWITCHER_URL + '?t=' + launchDetails.token, type: 'popup', focused: true, width: 1200, height: 800, left: 0, top: 0,
    });
  });

  it('Settings "own window": the popup window even over a web page', async () => {
    const { tab } = seed('https://example.com/a');
    await chrome.storage.local.set({ [KEY.PREFERENCES]: { ownWindow: true } });
    await background().openSwitcher(1, tab);
    expect(launch().context.mode).toBe('window');
    expect(launchInjections()).toEqual([]);
    expect(chrome.storage.session._data.has(KEY.OVERLAY)).toBe(false);
    expect(chrome.windows.create).toHaveBeenCalledWith(expect.objectContaining({ type: 'popup', url: background().SWITCHER_URL + '?t=' + launch().token }));
  });

  it('falls back to the popup window when the overlay cannot be injected', async () => {
    const { tab } = seed();
    chrome.scripting.executeScript.mockRejectedValueOnce(new Error('Cannot access contents of the page'));
    await background().openSwitcher(1, tab);
    expect(launch().context.mode).toBe('window');
    expect(chrome.windows.create).toHaveBeenCalledWith(expect.objectContaining({ type: 'popup', url: expect.stringContaining('?t=' + launch().token) }));
    expect(background().watchdog).toBeNull();
    expect(chrome.storage.session._data.has(KEY.OVERLAY)).toBe(false);
  });

  it('uses the active tab of the last focused window when given none, or an inactive one', async () => {
    const { tab } = seed();
    const other = chrome._addTab({ windowId: tab.windowId, url: 'https://other.com/' }); // not active
    await background().openSwitcher(1, other);
    expect(launch().context.sourceTab).toBe(tab.id);
  });

  it('does nothing with no tab at all; opens over private windows’ tabs too', async () => {
    await background().openSwitcher(1, null);
    expect(launch()).toBeUndefined();
    expect(background().opening).toBeNull();
    const chromeWindow = chrome._addWindow({ incognito: true });
    const tab = chrome._addTab({ windowId: chromeWindow.id, active: true, incognito: true, url: 'https://private.example/' });
    await background().openSwitcher(1, tab);
    expect(launch().context.sourceTab).toBe(tab.id);
  });

  it('keeps the window state, unless it is one the switcher cannot restore', async () => {
    const { tab } = seed('https://example.com/', { state: 'maximized' });
    await background().openSwitcher(1, tab);
    expect(launch().context.state).toBe('maximized');
    closeSwitcher();
    const minimized = seed('https://example.com/b', { state: 'minimized' });
    vi.advanceTimersByTime(LIMITS.OPENING_LOCK_MILLISECONDS);
    await background().openSwitcher(1, minimized.tab);
    expect(launch().context.state).toBe('normal');
    expect(background().stateOf({ state: 'fullscreen' })).toBe('fullscreen');
    expect(background().stateOf({})).toBe('normal');
    expect(background().stateOf(null)).toBe('normal');
  });

  it('the window state is asked for at the first open in a window; later launches say the one last known, without waiting for Chrome', async () => {
    const { tab, w: chromeWindow } = seed('https://example.com/', { state: 'maximized' });
    await background().openSwitcher(1, tab);
    closeSwitcher();
    chromeWindow.state = 'normal'; // (restored since)
    vi.advanceTimersByTime(LIMITS.OPENING_LOCK_MILLISECONDS);
    await background().openSwitcher(1, tab);
    expect(launch().context.state).toBe('maximized'); // as it was at the last open here...
    await flush();
    expect(background().openedIn).toEqual({ id: chromeWindow.id, state: 'normal' }); // ...and Chrome's answer to this open
    expect(background().openedStates.get(chromeWindow.id)).toBe('normal');
    // A cancel puts the window back in the state Chrome answered, not the launch's (Alt+Esc minimised it).
    chromeWindow.state = 'minimized';
    send({ type: MESSAGE.CLOSED, reason: 'cancel', window: chromeWindow.id, state: 'maximized', launch: launch().token }, fromSwitcherPage());
    await flush();
    expect(chrome.windows.update).toHaveBeenCalledWith(chromeWindow.id, { state: 'normal' });
  });

  it('once warm, nothing is awaited between the key and what shows the switcher: the screenshot, the launch, the frame and the page are all asked in the same turn', async () => {
    const { tab } = seed('https://example.com/a');
    await background().openSwitcher(1, tab); // the first open: the worker learns the settings, the window, that none is open
    closeSwitcher();
    vi.advanceTimersByTime(LIMITS.OPENING_LOCK_MILLISECONDS + 1);
    vi.clearAllMocks();
    const opened = background().openSwitcher(-1, tab, 'key', true); // (not awaited)
    expect(chrome.tabs.captureVisibleTab).toHaveBeenCalledTimes(1);
    expect(sent(MESSAGE.LAUNCH)).toHaveLength(1);
    expect(launchInjections()).toHaveLength(1);
    expect(sent(MESSAGE.CYCLE)).toEqual([]); // none is open: not asked
    expect(chrome.storage.local.get).not.toHaveBeenCalled(); // the settings are known
    const order = (mock) => mock.mock.invocationCallOrder[0];
    expect(order(chrome.tabs.captureVisibleTab)).toBeLessThan(order(chrome.scripting.executeScript)); // the page is pictured before anything covers it
    await opened;
    expect(launch().token).toBe(sent(MESSAGE.LAUNCH)[0].launch);
    expect(launchInjections()[0][0].args[4]).toBe(launch().token);
  });

  it('asks an open switcher to move only while one may be open: not after the last one said it closed', async () => {
    const { tab } = seed('https://example.com/a');
    await background().openSwitcher(1, tab);
    expect(cycleCalls()).toHaveLength(1); // a worker that has just started can't know
    expect(background().switcherMayBeOpen).toBe(true); // launched: it may answer from now on
    vi.advanceTimersByTime(LIMITS.OPENING_LOCK_MILLISECONDS + 1);
    await background().openSwitcher(1, tab);
    expect(cycleCalls()).toHaveLength(2);
    send({ type: MESSAGE.CLOSED, reason: 'switch', launch: 'an-older-launch' }, fromSwitcherPage()); // not the one that is open
    expect(background().switcherMayBeOpen).toBe(true);
    closeSwitcher();
    expect(background().switcherMayBeOpen).toBe(false);
    vi.advanceTimersByTime(LIMITS.OPENING_LOCK_MILLISECONDS + 1);
    await background().openSwitcher(1, tab);
    expect(cycleCalls()).toHaveLength(2);
  });

  it('the settings are kept in memory, and read again when they change', async () => {
    const { tab } = seed('https://example.com/a');
    await flush();
    expect(background().preferencesKnown).toMatchObject({ ownWindow: false });
    await chrome.storage.local.set({ [KEY.PREFERENCES]: { ownWindow: true } });
    await flush();
    expect(background().preferencesKnown).toMatchObject({ ownWindow: true });
    chrome.storage.local.get.mockClear();
    await background().openSwitcher(1, tab);
    expect(chrome.storage.local.get).not.toHaveBeenCalledWith(KEY.PREFERENCES);
    expect(launch().context.mode).toBe('window');
  });

  it('screenshots the page first unless its preview is fresh', async () => {
    const { tab } = seed('https://example.com/');
    await background().openSwitcher(1, tab);
    expect(chrome.tabs.captureVisibleTab).toHaveBeenCalledTimes(1);

    chrome.tabs.captureVisibleTab.mockClear();
    vi.advanceTimersByTime(LIMITS.OPENING_LOCK_MILLISECONDS);
    const { savePreview } = await import('../utils/store.js'); // the worker's own copy (one module per worker)
    await savePreview('https://example.com/', { img: PREVIEW_PREFIX + 'AAAA', t: Date.now() });
    chrome.storage.local.get.mockClear();
    await background().openSwitcher(1, tab);
    expect(chrome.tabs.captureVisibleTab).not.toHaveBeenCalled();
    expect(chrome.storage.local.get.mock.calls.flat()).not.toContain('pv:https://example.com/'); // the image is not read

    vi.advanceTimersByTime(LIMITS.OPENING_LOCK_MILLISECONDS + 1); // that preview is no longer fresh
    await background().openSwitcher(1, tab);
    expect(chrome.tabs.captureVisibleTab).toHaveBeenCalledTimes(1);
  });

  it('injects the overlay at once, while the screenshot is taken; the switcher is told when it is, and shows itself then', async () => {
    const { tab } = seed();
    let shoot;
    chrome.tabs.captureVisibleTab.mockReturnValueOnce(new Promise((resolve) => { shoot = resolve; }));
    await background().openSwitcher(1, tab);
    expect(launch().context).toMatchObject({ sourceTab: tab.id, mode: 'overlay', shot: true, shotBy: expect.any(Number) });
    expect(launchInjections()).toHaveLength(1); // not waiting for the screenshot...
    expect(launchInjections()[0][0].args[4]).toBe(launch().token);
    expect(launchInjections()[0][0].args[8]).toBe(true); // ...but the page puts the frame on screen only once the switcher shows itself
    expect(sent(MESSAGE.SHOT)).toEqual([]);
    shoot('data:image/jpeg;base64,AAAA');
    await flush();
    expect(sent(MESSAGE.SHOT)).toEqual([{ type: MESSAGE.SHOT, launch: launch().token }]);
    await flush();
    expect(keptScreenshot()).toBe(true); // taken before the switcher showed
    await vi.advanceTimersByTimeAsync(LIMITS.SHOT_WAIT_MILLISECONDS);
    expect(sent(MESSAGE.SHOT)).toHaveLength(1); // (told once)
  });

  it('a screenshot that takes longer than SHOT_WAIT_MILLISECONDS is not waited for, nor kept (it could picture the switcher): the switcher is told then', async () => {
    const { tab } = seed();
    slowScreenshot(LIMITS.SHOT_WAIT_MILLISECONDS + 50);
    await background().openSwitcher(1, tab);
    expect(launchInjections()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(LIMITS.SHOT_WAIT_MILLISECONDS - 1);
    expect(sent(MESSAGE.SHOT)).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(sent(MESSAGE.SHOT)).toEqual([{ type: MESSAGE.SHOT, launch: launch().token }]);
    await vi.advanceTimersByTimeAsync(100);
    await flush();
    expect(sent(MESSAGE.SHOT)).toHaveLength(1);
    expect(keptScreenshot()).toBe(false);
  });

  it('a fresh screenshot is not taken again: the page shows the overlay at once', async () => {
    const { tab } = seed('https://example.com/');
    const { savePreview } = await import('../utils/store.js');
    await savePreview('https://example.com/', { img: PREVIEW_PREFIX + 'AAAA', t: Date.now() });
    await background().openSwitcher(1, tab);
    expect(chrome.tabs.captureVisibleTab).not.toHaveBeenCalled();
    expect(launchInjections()[0][0].args[8]).toBe(false);
    expect(launch().context.shot).toBeUndefined();
    await vi.advanceTimersByTimeAsync(LIMITS.SHOT_WAIT_MILLISECONDS);
    expect(sent(MESSAGE.SHOT)).toEqual([]);
  });

  it('on a busy computer (Chrome\'s last screenshot was slow) none is taken over a page: the switcher shows at once', async () => {
    const { tab } = seed('https://example.com/');
    slowScreenshot(LIMITS.SHOT_BUDGET_MILLISECONDS + 1);
    await background().openSwitcher(1, tab); // (this one is waited for, and shows how slow they are now)
    await vi.advanceTimersByTimeAsync(LIMITS.SHOT_BUDGET_MILLISECONDS + 1);
    await flush();
    closeSwitcher();
    vi.advanceTimersByTime(LIMITS.OPENING_LOCK_MILLISECONDS + 1);
    chrome.tabs.captureVisibleTab.mockClear();
    await background().openSwitcher(1, tab);
    expect(chrome.tabs.captureVisibleTab).not.toHaveBeenCalled();
    expect(launch().context.shot).toBeUndefined();
    expect(launchInjections()[1][0].args[8]).toBe(false);
  });

  it('...but the popup window covers no page: the screenshot is taken however slow, and kept whenever it comes', async () => {
    const { tab } = seed('https://example.com/');
    await chrome.storage.local.set({ [KEY.PREFERENCES]: { ownWindow: true } });
    slowScreenshot(LIMITS.SHOT_WAIT_MILLISECONDS * 3);
    await background().openSwitcher(1, tab);
    await vi.advanceTimersByTimeAsync(LIMITS.SHOT_WAIT_MILLISECONDS * 3);
    await vi.advanceTimersByTimeAsync(LIMITS.GRAB_STALE_MILLISECONDS); // (kept a moment later: keeping it holds the worker up)
    await flush();
    expect(keptScreenshot()).toBe(true);
    closeSwitcher();
    vi.advanceTimersByTime(LIMITS.OPENING_LOCK_MILLISECONDS + 1);
    await background().openSwitcher(1, tab);
    expect(chrome.tabs.captureVisibleTab).toHaveBeenCalledTimes(2);
    expect(sent(MESSAGE.SHOT)).toEqual([]);
  });

  it('Lite mode (Settings): no screenshot as Windowful tabs opens', async () => {
    const { tab } = seed('https://example.com/');
    await chrome.storage.local.set({ [KEY.PREFERENCES]: { lite: true } });
    await background().openSwitcher(1, tab);
    expect(chrome.tabs.captureVisibleTab).not.toHaveBeenCalled();
    expect(launch().context.shot).toBeUndefined();
  });

  it('a page too busy to run the overlay\'s code (frozen) gets the popup window instead, after PAGE_FROZEN_MILLISECONDS', async () => {
    expect(LIMITS.PAGE_FROZEN_MILLISECONDS).toBeLessThan(background().WATCH_FIRST_MILLISECONDS); // (first: it calls off the watchdog)
    const { tab } = seed();
    chrome.scripting.executeScript.mockImplementationOnce(() => new Promise(() => {})); // the page never runs it
    const promise = background().openSwitcher(1, tab);
    await flush();
    expect(chrome.windows.create).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(LIMITS.PAGE_FROZEN_MILLISECONDS);
    await promise;
    expect(chrome.windows.create).toHaveBeenCalledTimes(1);
    expect(launch().context.mode).toBe('window'); // the overlay's launch is gone: if the page runs it late, it stays hidden
    expect(chrome.storage.session._data.get(KEY.OVERLAY)).toBeUndefined();
    expect(background().watchdog).toBeNull();
    // The frame was told of that launch straight: it is called off, and the page takes the overlay away when it can.
    expect(sent(MESSAGE.CANCEL)).toEqual([{ type: MESSAGE.CANCEL, launch: sent(MESSAGE.LAUNCH)[0].launch }]);
    expect(chrome.scripting.executeScript).toHaveBeenCalledWith({ target: { tabId: tab.id }, func: background().removeOverlay, injectImmediately: true });
  });

  it('queues presses made while a switcher is still loading, and READY hands them over', async () => {
    const { tab } = seed('chrome://newtab/');
    await background().openSwitcher(1, tab);
    await background().openSwitcher(1, tab);
    await background().openSwitcher(-1, tab);
    await background().openSwitcher(1, tab);
    expect(chrome.windows.create).toHaveBeenCalledTimes(1);
    expect(background().opening.extra).toBe(1);
    const { respond } = send({ type: MESSAGE.READY }, fromSwitcherPage());
    expect(respond).toHaveBeenCalledWith({ extra: 1 });
    expect(background().opening).toBeNull();
  });

  it('an Alt+R (palette) or Alt+E (stay open) pressed while it loads is handed over by READY too', async () => {
    const { tab } = seed('chrome://newtab/');
    await background().openSwitcher(-1, tab, 'key', true);
    await background().openSwitcher(-1, tab, 'key', true);
    await background().openSwitcher(0, tab);                     // Alt+E
    await background().openSwitcher(0, tab, 'key', false, true); // Alt+R
    expect(chrome.windows.create).toHaveBeenCalledTimes(1);
    expect(send({ type: MESSAGE.READY }, fromSwitcherPage()).respond).toHaveBeenCalledWith({ extra: -1, palette: true, stay: true });
    await background().openSwitcher(1, tab);
    await background().openSwitcher(0, tab, 'key', false, true); // just the palette this time
    expect(send({ type: MESSAGE.READY }, fromSwitcherPage()).respond).toHaveBeenCalledWith({ extra: 0, palette: true });
  });

  it('what to show, asked for while it loads, is handed over by READY too', async () => {
    const { tab } = seed('chrome://newtab/');
    await background().openSwitcher(1, tab);
    await background().openSwitcher(0, tab, 'icon', false, false, false, '', 'whats-new');
    expect(chrome.windows.create).toHaveBeenCalledTimes(1);
    expect(send({ type: MESSAGE.READY }, fromSwitcherPage()).respond).toHaveBeenCalledWith({ extra: 0, stay: true, show: 'whats-new' });
  });

  it('the opening lock does not outlast a clock set back', async () => {
    const { tab } = seed('chrome://newtab/');
    await background().openSwitcher(1, tab);
    vi.setSystemTime(Date.now() - 3600 * 1000);
    await background().openSwitcher(1, tab);
    expect(chrome.windows.create).toHaveBeenCalledTimes(2);
  });

  it('opens again once the opening lock has run out', async () => {
    const { tab } = seed('chrome://newtab/');
    await background().openSwitcher(1, tab);
    vi.advanceTimersByTime(LIMITS.OPENING_LOCK_MILLISECONDS);
    await background().openSwitcher(1, tab);
    expect(chrome.windows.create).toHaveBeenCalledTimes(2);
  });
});

describe('the screenshot taken as Alt goes down', () => {
  const altDown = (tab) => send({ type: MESSAGE.ALT_DOWN }, fromPage(tab));
  const deferredShot = () => {
    let shoot;
    chrome.tabs.captureVisibleTab.mockReturnValueOnce(new Promise((resolve) => { shoot = resolve; }));
    return (dataUrl = 'data:image/jpeg;base64,AAAA') => shoot(dataUrl);
  };
  // storeShot decodes the screenshot first: each decode is one screenshot kept.
  const decoded = () => { const decode = vi.fn(async () => null); vi.stubGlobal('createImageBitmap', decode); return decode; };
  afterEach(() => vi.unstubAllGlobals());

  it('starts the page’s screenshot; opening a moment later waits for that one instead of taking another', async () => {
    const decode = decoded();
    const { tab } = seed();
    const shoot = deferredShot();
    altDown(tab);
    await flush();
    expect(chrome.tabs.captureVisibleTab).toHaveBeenCalledTimes(1);
    await background().openSwitcher(1, tab);
    expect(chrome.tabs.captureVisibleTab).toHaveBeenCalledTimes(1);
    expect(launchInjections()[0][0].args[8]).toBe(true); // the switcher waits for it...
    expect(launch().context).toMatchObject({ shot: true, shotBy: Date.now() + LIMITS.SHOT_WAIT_MILLISECONDS }); // ...counted from when it was started
    expect(sent(MESSAGE.SHOT)).toHaveLength(0);
    shoot();
    await flush();
    expect(sent(MESSAGE.SHOT)).toEqual([{ type: MESSAGE.SHOT, launch: launch().token }]); // ...and is told once it is taken; then it is kept
    expect(decode).toHaveBeenCalledTimes(1);
  });

  it('started so long before the shortcut that it should have been taken by now: not waited for, nor kept', async () => {
    const decode = decoded();
    const { tab } = seed();
    const shoot = deferredShot();
    altDown(tab);
    await flush();
    vi.advanceTimersByTime(LIMITS.SHOT_WAIT_MILLISECONDS);
    await background().openSwitcher(1, tab);
    expect(chrome.tabs.captureVisibleTab).toHaveBeenCalledTimes(1);
    expect(launchInjections()[0][0].args[8]).toBe(false); // shown at once
    expect(launch().context.shot).toBeUndefined();
    shoot();
    await flush(10);
    await vi.advanceTimersByTimeAsync(LIMITS.GRAB_STALE_MILLISECONDS);
    await flush();
    expect(sent(MESSAGE.SHOT)).toEqual([]);
    expect(decode).not.toHaveBeenCalled();
  });

  it('none is started as Alt goes down on a busy computer (the browser\'s last screenshot was slow), nor in Lite mode', async () => {
    const { tab } = seed();
    slowScreenshot(LIMITS.SHOT_BUDGET_MILLISECONDS + 1);
    altDown(tab);
    await flush();
    await vi.advanceTimersByTimeAsync(LIMITS.SHOT_BUDGET_MILLISECONDS + 1);
    await flush();
    expect(chrome.tabs.captureVisibleTab).toHaveBeenCalledTimes(1); // (this one shows how slow they are now)
    await vi.advanceTimersByTimeAsync(LIMITS.GRAB_STALE_MILLISECONDS + LIMITS.PREVIEW_FRESH_MILLISECONDS);
    altDown(tab);
    await flush();
    expect(chrome.tabs.captureVisibleTab).toHaveBeenCalledTimes(1);
  });

  it('taken before the shortcut came, it isn’t waited for, and is kept only then (keeping it holds the worker up)', async () => {
    const decode = decoded();
    const { tab } = seed();
    altDown(tab);
    await flush(10);
    expect(decode).not.toHaveBeenCalled();
    await background().openSwitcher(1, tab);
    await flush();
    expect(chrome.tabs.captureVisibleTab).toHaveBeenCalledTimes(1);
    expect(launchInjections()[0][0].args[8]).toBe(false); // (the page shows the switcher at once)
    expect(sent(MESSAGE.SHOT)).toEqual([]);
    expect(decode).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(LIMITS.GRAB_STALE_MILLISECONDS);
    await flush();
    expect(decode).toHaveBeenCalledTimes(1); // once
  });

  it('is kept a moment later when no switcher opens', async () => {
    const decode = decoded();
    const { tab } = seed();
    altDown(tab);
    await flush(10);
    expect(chrome.tabs.captureVisibleTab).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(LIMITS.GRAB_STALE_MILLISECONDS - 1);
    expect(decode).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await flush();
    expect(decode).toHaveBeenCalledTimes(1);
    expect(background().grabs.size).toBe(0);
  });

  it('is thrown away when opening stopped waiting for it (the switcher may be in it)', async () => {
    const decode = decoded();
    const { tab } = seed();
    const shoot = deferredShot();
    altDown(tab);
    await flush();
    await background().openSwitcher(1, tab);
    await vi.advanceTimersByTimeAsync(LIMITS.SHOT_WAIT_MILLISECONDS);
    await flush();
    expect(sent(MESSAGE.SHOT)).toHaveLength(1);
    shoot();
    await flush(10);
    await vi.advanceTimersByTimeAsync(LIMITS.GRAB_STALE_MILLISECONDS);
    await flush();
    expect(decode).not.toHaveBeenCalled();
  });

  it('one of another tab of the window isn’t used: opening takes the screenshot of its own', async () => {
    const { tab, w: chromeWindow } = seed();
    deferredShot();
    altDown(tab);
    await flush();
    vi.advanceTimersByTime(LIMITS.CAPTURE_GAP_MILLISECONDS); // (Chrome allows the next one)
    const other = chrome._addTab({ windowId: chromeWindow.id, url: 'https://example.org/', active: true });
    await background().openSwitcher(1, other);
    await flush();
    expect(chrome.tabs.captureVisibleTab).toHaveBeenCalledTimes(2);
  });

  it('a screenshot stuck for a second is given up on: opening takes a new one', async () => {
    const { tab } = seed();
    chrome.tabs.captureVisibleTab.mockReturnValueOnce(new Promise(() => {})); // never settles
    altDown(tab);
    await flush();
    vi.advanceTimersByTime(LIMITS.GRAB_STALE_MILLISECONDS);
    expect(background().currentGrab(tab.windowId, tab.id)).toBe(null);
    await background().openSwitcher(1, tab);
    await flush();
    expect(chrome.tabs.captureVisibleTab).toHaveBeenCalledTimes(2);
  });

  it('not taken again while one is under way, nor when the preview is fresh', async () => {
    const { tab } = seed('https://example.com/');
    deferredShot();
    altDown(tab);
    await flush();
    altDown(tab);
    await flush();
    expect(chrome.tabs.captureVisibleTab).toHaveBeenCalledTimes(1);

    const other = seed('https://example.org/').tab;
    const { savePreview } = await import('../utils/store.js'); // the worker's own copy (one module per worker)
    await savePreview('https://example.org/', { img: PREVIEW_PREFIX + 'AAAA', t: Date.now() });
    altDown(other);
    await flush();
    expect(chrome.tabs.captureVisibleTab).toHaveBeenCalledTimes(1);
  });

  it('not taken while Windowful tabs is opening or over the page, in a tab not shown, or for anyone but a page', async () => {
    const { tab } = seed();
    chrome.tabs.captureVisibleTab.mockReturnValueOnce(new Promise(() => {}));
    await background().openSwitcher(1, tab); // opening (and then over the page)
    chrome.tabs.captureVisibleTab.mockClear();
    altDown(tab);
    await flush();
    vi.advanceTimersByTime(LIMITS.OPENING_LOCK_MILLISECONDS + LIMITS.GRAB_STALE_MILLISECONDS);
    altDown(tab);
    await flush();
    expect(chrome.tabs.captureVisibleTab).not.toHaveBeenCalled();

    const shown = seed().tab;
    send({ type: MESSAGE.ALT_DOWN }, fromPage({ ...shown, active: false }));
    send({ type: MESSAGE.ALT_DOWN }, fromSwitcherPage(shown));
    await flush();
    expect(chrome.tabs.captureVisibleTab).not.toHaveBeenCalled();
  });
});

describe('injectInto', () => {
  it('launches the overlay right away with the token', async () => {
    await background().injectInto(7, 'tok', false);
    expect(chrome.scripting.executeScript).toHaveBeenCalledWith({
      target: { tabId: 7 }, func: background().overlayHost,
      args: [background().SWITCHER_URL, background().EXTENSION_REAL_ORIGIN, FRAME_MESSAGE, 'launch', 'tok', false, LIMITS.STANDBY_DROP_MILLISECONDS, 'Windowful tabs tab switcher', false],
      injectImmediately: true,
    });
  });
});

describe('prepareSwitcher / prepareActiveTabs', () => {
  const standbyCalls = () => chrome.scripting.executeScript.mock.calls.filter(([options]) => options.func === background().overlayHost && options.args[3] === 'standby');

  it('puts a standby frame into the shown web page, once per burst, with a standby token for that tab', async () => {
    const { tab } = seed();
    background().prepareSwitcher(tab, 250);
    background().prepareSwitcher(tab, 250);
    expect(background().standbyTimers.has(tab.id)).toBe(true);
    await vi.advanceTimersByTimeAsync(250);
    await flush();
    expect(standbyCalls()).toHaveLength(1);
    const token = standbyCalls()[0][0].args[4];
    expect(standbyCalls()[0][0]).toEqual({
      target: { tabId: tab.id }, func: background().overlayHost,
      args: [background().SWITCHER_URL, background().EXTENSION_REAL_ORIGIN, FRAME_MESSAGE, 'standby', token, false, LIMITS.STANDBY_DROP_MILLISECONDS, 'Windowful tabs tab switcher'],
      injectImmediately: true,
    });
    const { checkStandby } = await import('../utils/store.js');
    expect(await checkStandby(token)).toEqual({ tabId: tab.id, windowId: tab.windowId });
    expect(background().standbyTimers.has(tab.id)).toBe(false);
  });

  it('skips hidden and non-web tabs; a private window’s get one too', async () => {
    const base = { id: 1, active: true, url: 'https://a.com/', incognito: false };
    for (const tab of [null, { ...base, active: false }, { ...base, url: 'chrome://newtab/' }, { ...base, url: undefined }]) background().prepareSwitcher(tab);
    vi.advanceTimersByTime(10);
    await flush();
    expect(standbyCalls()).toHaveLength(0);
    background().prepareSwitcher({ ...seed().tab, incognito: true });
    vi.advanceTimersByTime(0);
    await flush();
    expect(standbyCalls()).toHaveLength(1);
  });

  it('a failed injection is swallowed', async () => {
    chrome.scripting.executeScript.mockRejectedValueOnce(new Error('no'));
    background().prepareSwitcher(seed().tab);
    vi.advanceTimersByTime(0);
    await flush();
    expect(standbyCalls()).toHaveLength(1);
  });

  it('prepareActiveTabs covers the active web tab of every normal window', async () => {
    seed('https://a.com/');
    seed('chrome://newtab/');
    const thirdChromeWindow = chrome._addWindow();
    chrome._addTab({ windowId: thirdChromeWindow.id, url: 'https://b.com/' }); // not active
    chrome._addTab({ windowId: thirdChromeWindow.id, url: 'https://c.com/', active: true });
    await background().prepareActiveTabs();
    await vi.advanceTimersByTimeAsync(0);
    await flush();
    expect(standbyCalls().map(([options]) => options.target.tabId)).toEqual([1, 4]);
  });
});

describe('watchdog', () => {
  async function openOverlay(hold = false) {
    const seeded = seed();
    await background().openSwitcher(1, seeded.tab, 'key', hold);
    await flush(); // (the page is told the screenshot is taken)
    chrome.scripting.executeScript.mockClear();
    return seeded;
  }

  it('no READY and no sign of the overlay: removes it and opens the popup window', async () => {
    const { tab } = await openOverlay();
    await vi.advanceTimersByTimeAsync(background().WATCH_FIRST_MILLISECONDS);
    await flush();
    expect(chrome.scripting.executeScript).toHaveBeenCalledWith({ target: { tabId: tab.id }, func: background().removeOverlay, injectImmediately: true });
    expect(launch().context.mode).toBe('window');
    expect(chrome.windows.create).toHaveBeenCalledWith(expect.objectContaining({ type: 'popup', url: background().SWITCHER_URL + '?t=' + launch().token }));
    expect(background().watchdog).toBeNull();
    expect(background().opening).toBeNull();
    expect(chrome.storage.session._data.has(KEY.OVERLAY)).toBe(false);
  });

  it('READY in time disarms it', async () => {
    await openOverlay();
    send({ type: MESSAGE.READY }, fromSwitcherPage());
    expect(background().watchdog).toBeNull();
    await vi.advanceTimersByTimeAsync(LIMITS.OVERLAY_WATCHDOG_MILLISECONDS * 3);
    expect(chrome.windows.create).not.toHaveBeenCalled();
  });

  it('an overlay that is there but slow gets one more moment', async () => {
    await openOverlay();
    chrome.scripting.executeScript.mockResolvedValueOnce([{ result: true }]);
    await vi.advanceTimersByTimeAsync(background().WATCH_FIRST_MILLISECONDS);
    expect(chrome.windows.create).not.toHaveBeenCalled();
    expect(background().watchdog).not.toBeNull();
    await vi.advanceTimersByTimeAsync(LIMITS.OVERLAY_WATCHDOG_MILLISECONDS);
    await flush();
    expect(chrome.windows.create).toHaveBeenCalledTimes(1);
  });

  it('a page that replaced its document gets the overlay again, with a fresh token', async () => {
    const { tab } = await openOverlay(true);
    const first = launch().token;
    chrome.scripting.executeScript.mockResolvedValueOnce([{ result: false }]);
    await vi.advanceTimersByTimeAsync(background().WATCH_FIRST_MILLISECONDS);
    await flush();
    const fresh = launch();
    expect(fresh.token).not.toBe(first);
    expect(fresh.context).toMatchObject({ mode: 'overlay', hold: true });
    expect(chrome.scripting.executeScript).toHaveBeenLastCalledWith(expect.objectContaining({
      target: { tabId: tab.id }, func: background().overlayHost, args: expect.arrayContaining(['launch', fresh.token, true]),
    }));
    expect(background().watchdog.token).toBe(fresh.token);
    expect(chrome.windows.create).not.toHaveBeenCalled();
  });

  it('gives up after two retries', async () => {
    await openOverlay();
    chrome.scripting.executeScript.mockResolvedValue([{ result: false }]);
    await vi.advanceTimersByTimeAsync(background().WATCH_FIRST_MILLISECONDS);
    await vi.advanceTimersByTimeAsync(LIMITS.OVERLAY_WATCHDOG_MILLISECONDS);
    expect(chrome.windows.create).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(LIMITS.OVERLAY_WATCHDOG_MILLISECONDS);
    await flush();
    expect(chrome.windows.create).toHaveBeenCalledTimes(1);
  });

  it('a newer arm replaces the old one; disarm stops it', async () => {
    const windowBounds = { width: 1000, height: 700 };
    background().armWatchdog('a', 1, windowBounds, { sourceTab: 1, window: 1, direction: 1 });
    background().armWatchdog('b', 1, windowBounds, { sourceTab: 1, window: 1, direction: 1 });
    expect(background().watchdog.token).toBe('b');
    background().disarmWatchdog();
    expect(background().watchdog).toBeNull();
    await vi.advanceTimersByTimeAsync(10000);
    expect(chrome.scripting.executeScript).not.toHaveBeenCalled();
    expect(chrome.windows.create).not.toHaveBeenCalled();
  });
});

describe('openPopupWindow', () => {
  it('covers the window it came from', async () => {
    await background().openPopupWindow({ left: 100, top: 50, width: 1600, height: 1000, state: 'normal' }, 'tok');
    expect(chrome.windows.create).toHaveBeenCalledWith({
      url: background().SWITCHER_URL + '?t=tok', type: 'popup', focused: true, width: 1600, height: 1000, left: 100, top: 50,
    });
  });

  it('a small source window gives at least 1000x680, centred on it (not a window barely wider than the palette)', async () => {
    await background().openPopupWindow({ left: 400, top: 300.4, width: 600, height: 400 }, 'tok');
    expect(chrome.windows.create).toHaveBeenCalledWith(expect.objectContaining({ width: 1000, height: 680, left: 200, top: 160 }));
  });

  it('grown near the top of the screen, it never starts above it', async () => {
    await background().openPopupWindow({ left: 0, top: 10, width: 700, height: 300 }, 'tok');
    expect(chrome.windows.create).toHaveBeenCalledWith(expect.objectContaining({ width: 1000, height: 680, left: -150, top: 0 }));
  });

  it('a window wide enough but short only grows in height', async () => {
    await background().openPopupWindow({ left: 100, top: 400, width: 1400, height: 500 }, 'tok');
    expect(chrome.windows.create).toHaveBeenCalledWith(expect.objectContaining({ width: 1400, height: 680, left: 100, top: 310 }));
  });

  it('assumes 1280x800 at the corner when the window is unknown', async () => {
    await background().openPopupWindow({}, 'tok');
    expect(chrome.windows.create).toHaveBeenCalledWith(expect.objectContaining({ width: 1280, height: 800, left: 0, top: 0 }));
  });

  it.each(['maximized', 'fullscreen'])('over a %s window: maximized, without bounds', async (state) => {
    await background().openPopupWindow({ left: 0, top: 0, width: 1920, height: 1080, state }, 'tok');
    expect(chrome.windows.create).toHaveBeenCalledWith({ url: background().SWITCHER_URL + '?t=tok', type: 'popup', focused: true, state: 'maximized' });
  });

  it('lets Chrome place it when the bounds are rejected', async () => {
    chrome.windows.create.mockRejectedValueOnce(new Error('Invalid value for bounds'));
    await background().openPopupWindow({ width: 900, height: 600 }, 'tok');
    expect(chrome.windows.create).toHaveBeenLastCalledWith({ url: background().SWITCHER_URL + '?t=tok', type: 'popup', focused: true });
  });
});

describe('captureOne / reopenOver', () => {
  it('reopenOver(null) does nothing', async () => {
    await background().reopenOver(null);
    expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
  });

  it('reopenOver opens the switcher over that tab, even while another opening is pending', async () => {
    const { tab } = seed('chrome://newtab/');
    await background().openSwitcher(-1, tab);
    await background().reopenOver(tab.id);
    expect(chrome.windows.create).toHaveBeenCalledTimes(2);
    expect(launch().context).toMatchObject({ sourceTab: tab.id, direction: 1, resume: true }); // (the switcher reads the note it left)
  });

  it('only a reopen says there is a note to resume from', async () => {
    const { tab } = seed('chrome://newtab/');
    await background().openSwitcher(-1, tab);
    expect(launch().context.resume).toBeUndefined();
  });

  it('reopenOver ignores a tab that is gone', async () => {
    await expect(background().reopenOver(999)).resolves.toBeUndefined();
    expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
  });

  it('captureOne visits the one tab, captures it and reports it', async () => {
    const { tab } = seed();
    const other = chrome._addTab({ windowId: tab.windowId, url: 'https://other.com/' });
    const promise = background().captureOne(other.id, null);
    await vi.advanceTimersByTimeAsync(5000);
    expect(await promise).toEqual({ ok: true });
    expect(chrome.tabs.update).toHaveBeenCalledWith(other.id, { active: true });
    expect(chrome.tabs.captureVisibleTab).toHaveBeenCalled();
  });

  it('captureOne says ok:false when there was nothing to capture', async () => {
    seed();
    const promise = background().captureOne(999, null);
    await vi.advanceTimersByTimeAsync(100);
    expect(await promise).toEqual({ ok: false });
  });
});

describe('a quick Alt+Q / Alt+W tap the overlay or the window could not hear end', () => {
  // The page's frames: the top one saw nothing, an embedded one (where the focus was) saw Alt let go.
  const framesSawAltUp = () => chrome.scripting.executeScript.mockImplementation(async (options) => (options.target.allFrames
    ? [{ frameId: 0, result: { state: 'unknown', at: 0 } }, { frameId: 4, result: { state: 'up', at: Date.now() } }]
    : [{ frameId: 0, result: undefined }]));
  const releasedCalls = () => chrome.scripting.executeScript.mock.calls.filter(([options]) => options.func === background().overlayHost && options.args[3] === 'released');

  it('over a page: the overlay is told, with its launch token', async () => {
    const { tab } = seed();
    framesSawAltUp();
    chrome.commands.onCommand._emit('open-switcher', tab);
    await flush(10);
    expect(releasedCalls()).toHaveLength(1);
    expect(releasedCalls()[0][0].args[4]).toBe(launchInjections()[0][0].args[4]);
  });

  it('Settings "own window": the window opens already released', async () => {
    const { tab } = seed();
    await chrome.storage.local.set({ prefs: { ownWindow: true } });
    framesSawAltUp();
    chrome.commands.onCommand._emit('open-switcher', tab);
    await flush(10);
    expect(launch().context).toMatchObject({ mode: 'window', hold: true, released: true });
  });

  it('Alt still held in the frame that saw it last: nothing is told', async () => {
    const { tab } = seed();
    chrome.scripting.executeScript.mockImplementation(async (options) => (options.target.allFrames
      ? [{ frameId: 0, result: { state: 'up', at: Date.now() - 5000 } }, { frameId: 4, result: { state: 'down', at: Date.now() } }]
      : [{ frameId: 0, result: undefined }]));
    chrome.commands.onCommand._emit('open-switcher', tab);
    await flush(10);
    expect(releasedCalls()).toHaveLength(0);
  });
});
