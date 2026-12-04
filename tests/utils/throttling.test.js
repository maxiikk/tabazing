// Throttling a tab (utils/throttling.js, utils/throttle-settings.js): the presets and custom settings as kept, the DevTools
// protocol commands they make, and the debugger attached once per tab, detached when throttling stops, the tabs throttled
// kept for the switcher; nothing without the "debugger" permission or in Firefox.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { KEY } from '../../utils/constants.js';
import { cleanThrottle, throttleCommands } from '../../utils/throttle-settings.js';

let throttling, tab;
const commands = (tabId) => chrome._data.debuggee.get(tabId).map(([method]) => method);
beforeEach(async () => {
  vi.resetModules();
  throttling = await import('../../utils/throttling.js');
  tab = chrome._addTab({ url: 'https://shop.example/' });
});

describe('throttle settings', () => {
  it('a preset is its own values; anything else Slow 3G; custom ones whole numbers within bounds', () => {
    expect(cleanThrottle({ preset: 'fast-3g', latency: 1, cache: true, cpu: 4 })).toEqual({ preset: 'fast-3g', offline: false, latency: 563, download: 1440, upload: 675, cache: true, cpu: 4 });
    expect(cleanThrottle(null)).toEqual({ preset: 'slow-3g', offline: false, latency: 2000, download: 400, upload: 400, cache: false, cpu: 1 });
    expect(cleanThrottle({ preset: 'custom', latency: '250.4', download: -5, upload: 1e9, cpu: 3, offline: true }))
      .toEqual({ preset: 'custom', offline: false, latency: 250, download: 0, upload: 1_000_000, cache: false, cpu: 1 });
  });
  it('the commands: speeds in bytes a second (unlimited -1), offline, the cache, the processor', () => {
    expect(throttleCommands(cleanThrottle({ preset: 'custom', latency: 100, download: 8, upload: 0, cache: true, cpu: 6 }))).toEqual([
      ['Network.enable', {}],
      ['Network.emulateNetworkConditions', { offline: false, latency: 100, downloadThroughput: 1000, uploadThroughput: -1 }],
      ['Network.setCacheDisabled', { cacheDisabled: true }],
      ['Emulation.setCPUThrottlingRate', { rate: 6 }],
    ]);
    expect(throttleCommands(cleanThrottle({ preset: 'offline' }))[1][1].offline).toBe(true);
  });
});

describe('throttling a tab', () => {
  it('attaches the debugger, sends the commands and keeps the tab with when it started', async () => {
    expect(await throttling.throttleTab(tab.id, { preset: 'slow-4g' }, 1000)).toEqual({ ok: true, settings: cleanThrottle({ preset: 'slow-4g' }) });
    expect(chrome.debugger.attach).toHaveBeenCalledWith({ tabId: tab.id }, '1.3');
    expect(commands(tab.id)).toEqual(['Network.enable', 'Network.emulateNetworkConditions', 'Network.setCacheDisabled', 'Emulation.setCPUThrottlingRate']);
    expect(await throttling.throttledTabs()).toEqual({ [tab.id]: { ...cleanThrottle({ preset: 'slow-4g' }), since: 1000 } });
  });
  it('changed: the same attachment, the new commands, the same start', async () => {
    await throttling.throttleTab(tab.id, { preset: 'slow-4g' }, 1000);
    expect((await throttling.throttleTab(tab.id, { preset: 'offline' }, 5000)).ok).toBe(true);
    expect(chrome.debugger.attach).toHaveBeenCalledTimes(1);
    expect(chrome._data.debuggee.get(tab.id).at(-3)).toEqual(['Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }]);
    expect((await throttling.throttledTabs())[tab.id]).toMatchObject({ preset: 'offline', since: 1000 });
  });
  it('the debugger already attached (the network inspector’s): used as it is', async () => {
    await chrome.debugger.attach({ tabId: tab.id }, '1.3');
    expect((await throttling.throttleTab(tab.id, {})).ok).toBe(true);
    expect(commands(tab.id)).toContain('Network.emulateNetworkConditions');
  });
  it('without the permission, or in Firefox: nothing done', async () => {
    chrome.permissions.contains.mockResolvedValueOnce(false);
    expect(await throttling.throttleTab(tab.id, {})).toEqual({ ok: false, reason: 'permission' });
    expect(await throttling.canThrottle()).toBe(true);
    vi.resetModules();
    chrome.runtime.getURL.mockImplementationOnce((path = '') => `moz-extension://u/${path}`);
    const firefox = await import('../../utils/throttling.js');
    expect(await firefox.throttleTab(tab.id, {})).toEqual({ ok: false, reason: 'unavailable' });
    expect(await firefox.canThrottle()).toBe(false);
    expect(chrome.debugger.attach).not.toHaveBeenCalled();
  });
  it('a tab that can’t be debugged: what the browser said; a command refused: detached again', async () => {
    expect(await throttling.throttleTab(999, {})).toEqual({ ok: false, reason: 'attach', message: 'No tab with given id 999.' });
    chrome.debugger.sendCommand.mockRejectedValueOnce(new Error('Cannot access a chrome:// URL'));
    expect(await throttling.throttleTab(tab.id, {})).toEqual({ ok: false, reason: 'command', message: 'Cannot access a chrome:// URL' });
    expect(chrome._data.debuggee.has(tab.id)).toBe(false);
    expect(await throttling.throttledTabs()).toEqual({});
  });
  it('turned off: detached and forgotten; forgetting a tab not throttled changes nothing', async () => {
    await throttling.throttleTab(tab.id, {});
    expect(await throttling.unthrottleTab(tab.id)).toBe(true);
    expect(chrome._data.debuggee.has(tab.id)).toBe(false);
    expect(chrome.storage.session._data.get(KEY.THROTTLING)).toEqual({});
    expect(await throttling.unthrottleTab(tab.id)).toBe(false);
    chrome.storage.session.set.mockClear();
    await throttling.forgetThrottled(tab.id);
    expect(chrome.storage.session.set).not.toHaveBeenCalled();
  });
});
