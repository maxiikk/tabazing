// utils/update-check.js: the first switcher open of a browser session looks (once), a store's copy asks its store (never
// GitHub), the helper is asked only its own commands, Skip / Remind me later are kept, and the daily look's alarm.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { KEY, VERSION, UPDATE_ALARM } from '../../utils/constants.js';
import {
  firstOpen, checkForUpdate, readUpdateState, writeUpdateState, installType, forgetInstallType, askHelper, updateAction, badgeVersion,
  scheduleDailyCheck, afterUpdate, reloadInto, remoteReleases,
} from '../../utils/update-check.js';
import { HELPER_NAME } from '../../utils/updater.js';

const NEWER = '99.0.0';
const manifestAnswer = (version, etag = '"v1"') => ({ status: 200, ok: true, text: async () => JSON.stringify({ version }), headers: { get: (name) => (name.toLowerCase() === 'etag' ? etag : null) } });

let fetch;
beforeEach(() => {
  forgetInstallType();
  fetch = vi.fn(async () => manifestAnswer(NEWER));
  vi.stubGlobal('fetch', fetch);
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('the first open of a browser session', () => {
  it('looks once: the first open says to show the notice, every later one does nothing', async () => {
    const first = await firstOpen({ fetch });
    expect(first).toMatchObject({ notify: true, first: true, version: NEWER });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect((await chrome.storage.session.get(KEY.UPDATE_OPENED))[KEY.UPDATE_OPENED]).toBe(true);
    expect(await firstOpen({ fetch })).toEqual({ notify: false, first: false });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(await readUpdateState()).toMatchObject({ latest: NEWER, etag: '"v1"', error: '' });
  });

  it('a new session (the session storage emptied as the browser starts) looks again', async () => {
    await firstOpen({ fetch });
    await chrome.storage.session.clear();
    expect((await firstOpen({ fetch })).first).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[1][1].headers).toEqual({ 'If-None-Match': '"v1"' }); // (the ETag of the last answer)
  });

  it('automatic looks off: nothing asked of GitHub', async () => {
    expect(await firstOpen({ fetch, preferences: { updateCheck: false } })).toEqual({ notify: false, first: true });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('skipped or put off: no notice', async () => {
    await writeUpdateState({ skipped: NEWER });
    expect((await firstOpen({ fetch })).notify).toBe(false);
    await chrome.storage.session.clear();
    await updateAction({ action: 'snooze' });
    await writeUpdateState({ skipped: '' });
    expect((await firstOpen({ fetch })).notify).toBe(false);
  });

  it('“missed” (the switcher closed before the notice showed): the next open looks again', async () => {
    await updateAction({ action: 'first-open' });
    expect((await updateAction({ action: 'first-open' })).first).toBe(false);
    await updateAction({ action: 'missed' });
    expect(await updateAction({ action: 'first-open' })).toMatchObject({ ok: true, first: true, notify: true, installType: 'development', store: false });
  });

  it('Skip keeps the version; Remind me later a day', async () => {
    const before = Date.now();
    expect((await updateAction({ action: 'skip', version: NEWER })).state.skipped).toBe(NEWER);
    const { state } = await updateAction({ action: 'snooze' });
    expect(state.snoozedUntil).toBeGreaterThanOrEqual(before + 24 * 60 * 60 * 1000);
  });
});

describe('by how it was installed', () => {
  it('unpacked: GitHub’s manifest', async () => {
    expect(await installType()).toBe('development');
    expect((await checkForUpdate()).latest).toBe(NEWER);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(chrome.runtime.requestUpdateCheck).not.toHaveBeenCalled();
  });

  it('from a store: the store’s own check, never GitHub; nor the helper', async () => {
    chrome.management.getSelf.mockResolvedValue({ installType: 'normal' });
    chrome.runtime.requestUpdateCheck.mockResolvedValue({ status: 'update_available', version: NEWER });
    expect(await checkForUpdate()).toMatchObject({ latest: NEWER, error: '' });
    chrome.runtime.requestUpdateCheck.mockResolvedValue({ status: 'throttled' });
    expect(await checkForUpdate()).toMatchObject({ latest: NEWER, error: 'throttled' });
    chrome.runtime.requestUpdateCheck.mockResolvedValue({ status: 'no_update' });
    expect(await checkForUpdate()).toMatchObject({ latest: VERSION, error: '' });
    expect(fetch).not.toHaveBeenCalled();
    expect(await updateAction({ action: 'helper', command: 'status' })).toEqual({ ok: false, error: 'forbidden' });
    expect(chrome.runtime.sendNativeMessage).not.toHaveBeenCalled();
    expect(await updateAction({ action: 'state' })).toMatchObject({ ok: true, installType: 'normal', store: true, version: VERSION });
  });

  it('a store copy’s downloaded update (onUpdateAvailable) is what “Update now” puts in', async () => {
    chrome.management.getSelf.mockResolvedValue({ installType: 'normal' });
    const { noteStoreUpdate } = await import('../../utils/update-check.js');
    await noteStoreUpdate({ version: NEWER });
    expect(await updateAction({ action: 'store-update' })).toEqual({ ok: true, version: NEWER });
  });
});

describe('askHelper', () => {
  it('sends only its own commands', async () => {
    expect(await askHelper('rm -rf /')).toMatchObject({ ok: false, error: 'unknown-command' });
    expect(await updateAction({ action: 'helper', command: 'exec' })).toMatchObject({ ok: false, error: 'unknown-command' });
    expect(chrome.runtime.sendNativeMessage).not.toHaveBeenCalled();
  });

  it('without the permission: not allowed, nothing sent', async () => {
    chrome.permissions.contains.mockResolvedValue(false);
    expect(await askHelper('status')).toMatchObject({ ok: false, error: 'not-allowed' });
    expect(chrome.runtime.sendNativeMessage).not.toHaveBeenCalled();
  });

  it('not installed: said so', async () => {
    expect(await askHelper('status')).toMatchObject({ ok: false, error: 'not-installed', detail: 'Specified native messaging host not found.' });
  });

  it('a pull: { command, build }, to the helper by its name; its answer checked', async () => {
    chrome.runtime.sendNativeMessage.mockResolvedValue({ ok: true, version: NEWER, before: 'a1', after: 'b2', changed: ['switcher.js'] });
    expect(await askHelper('pull', { build: true })).toMatchObject({ ok: true, version: NEWER, changed: ['switcher.js'] });
    expect(chrome.runtime.sendNativeMessage).toHaveBeenCalledWith(HELPER_NAME, { command: 'pull', build: true });
    chrome.runtime.sendNativeMessage.mockResolvedValue({ ok: false, error: 'diverged', detail: 'ahead 2' });
    expect(await askHelper('pull')).toEqual({ ok: false, error: 'diverged', detail: 'ahead 2' });
    expect(chrome.runtime.sendNativeMessage).toHaveBeenLastCalledWith(HELPER_NAME, { command: 'pull', build: false });
  });

  it('a helper that never answers times out', async () => {
    vi.useFakeTimers();
    chrome.runtime.sendNativeMessage.mockImplementation(() => new Promise(() => {}));
    const asking = askHelper('status', { timeout: 1000 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(await asking).toMatchObject({ ok: false, error: 'failed' });
  });
});

describe('the toolbar’s dot and the daily look', () => {
  it('badgeVersion: a newer version not skipped; nothing with the looks off', async () => {
    await writeUpdateState({ latest: NEWER });
    expect(await badgeVersion({})).toBe(NEWER);
    expect(await badgeVersion({ updateCheck: false })).toBe('');
    await writeUpdateState({ skipped: NEWER });
    expect(await badgeVersion({})).toBe('');
  });

  it('scheduleDailyCheck sets the alarm when asked for, and clears it after', async () => {
    await scheduleDailyCheck({ updateDaily: true });
    expect(await chrome.alarms.get(UPDATE_ALARM)).toBeTruthy();
    await scheduleDailyCheck({ updateDaily: true, updateCheck: false });
    expect(await chrome.alarms.get(UPDATE_ALARM)).toBeFalsy();
  });
});

describe('the reload into the new version', () => {
  it('keeps what it updates from, then reloads; the new version, started, says it was updated', async () => {
    vi.useFakeTimers();
    await reloadInto({ to: NEWER, route: 'helper' });
    expect((await readUpdateState()).applying).toMatchObject({ from: VERSION, to: NEWER, route: 'helper' });
    await vi.advanceTimersByTimeAsync(200);
    expect(chrome.runtime.reload).toHaveBeenCalled();
    expect(await afterUpdate()).toBe(false); // (still the old version running here)
    await writeUpdateState({ applying: { from: '1.0.0', to: VERSION, route: 'helper', at: 1 } });
    expect(await afterUpdate()).toBe(true);
    expect((await readUpdateState()).applying).toBe(null);
  });
});

describe('remoteReleases', () => {
  it('reads the versions between this one and the latest from the newest changelog', async () => {
    const changelog = `# Changelog\n\n## [Unreleased]\n\n## [${NEWER}] - 2030-01-01\n\n### Added\n\n- Something new.\n\n## [${VERSION}] - 2026-12-09\n\n### Fixed\n\n- Old.\n`;
    fetch.mockResolvedValue({ ok: true, status: 200, text: async () => changelog });
    const { ok, releases } = await remoteReleases(NEWER);
    expect(ok).toBe(true);
    expect(releases.map((release) => release.version)).toEqual([NEWER]);
    fetch.mockRejectedValue(new TypeError('offline'));
    expect(await remoteReleases(NEWER)).toEqual({ ok: false, releases: [] });
  });
});
