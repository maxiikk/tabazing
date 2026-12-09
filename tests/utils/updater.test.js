// utils/updater.js: which version is newer, when to say so (skipped, put off), the look at GitHub's manifest (its ETag),
// how each kind of install updates, and what the helper's answers and the browser's errors about it mean.
import { describe, it, expect, vi } from 'vitest';
import {
  DEFAULT_SOURCES, updateSources, isLocalBase, cleanUpdateState, isNewer, waitingVersion, shouldNotify, snoozed, skipped, SNOOZE_MILLISECONDS,
  checkRemote, releasesBetween, isStoreInstall, installRoute, ROUTE_STEPS, HELPER_COMMANDS, nativeErrorCode, helperAnswer,
  helperInstallCommand, helperUninstallCommand,
} from '../../utils/updater.js';

const NOW = 1_800_000_000_000;
const answer = (status, body = '', headers = {}) => ({
  status, ok: status >= 200 && status < 300,
  text: async () => body,
  headers: { get: (name) => headers[name.toLowerCase()] ?? null },
});

describe('versions', () => {
  it('isNewer compares each number, not the text', () => {
    expect(isNewer('6.10.0', '6.9.9')).toBe(true);
    expect(isNewer('7.0.0', '6.58.0')).toBe(true);
    expect(isNewer('6.58.0', '6.58.0')).toBe(false);
    expect(isNewer('6.57.9', '6.58.0')).toBe(false);
    expect(isNewer('', '6.58.0')).toBe(false);
    expect(isNewer('latest', '6.58.0')).toBe(false);
  });

  it('waitingVersion: the store’s downloaded one first, else GitHub’s newer one, else none', () => {
    expect(waitingVersion(cleanUpdateState({ latest: '6.59.0' }), '6.58.0')).toBe('6.59.0');
    expect(waitingVersion(cleanUpdateState({ latest: '6.58.0' }), '6.58.0')).toBe('');
    expect(waitingVersion(cleanUpdateState({ latest: '6.59.0', storeReady: '6.60.0' }), '6.58.0')).toBe('6.60.0');
    expect(waitingVersion(cleanUpdateState({ storeReady: '6.57.0' }), '6.58.0')).toBe('');
  });

  it('releasesBetween keeps the versions after the installed one up to the latest, newest first', () => {
    const releases = ['6.57.0', '6.58.0', '6.59.0', '6.60.0', '6.61.0'].map((version) => ({ version }));
    expect(releasesBetween(releases, '6.58.0', '6.60.0').map((release) => release.version)).toEqual(['6.60.0', '6.59.0']);
  });
});

describe('what is kept', () => {
  it('cleanUpdateState keeps only well-formed fields', () => {
    expect(cleanUpdateState({ latest: 'x', checked: -5, etag: 7, skipped: '6.59.0', snoozedUntil: NaN, applying: { from: 'no' }, junk: 1 }))
      .toEqual({ etag: '', latest: '', checked: 0, error: '', skipped: '6.59.0', snoozedUntil: 0, storeReady: '', applying: null });
    expect(cleanUpdateState({ applying: { from: '6.58.0', to: '6.59.0', route: 'helper', at: NOW } }).applying).toEqual({ from: '6.58.0', to: '6.59.0', route: 'helper', at: NOW });
    expect(cleanUpdateState(null)).toEqual(cleanUpdateState({}));
  });
});

describe('when to say so', () => {
  const newer = cleanUpdateState({ latest: '6.59.0' });

  it('a newer version: yes; the same or none: no', () => {
    expect(shouldNotify(newer, '6.58.0', NOW)).toBe(true);
    expect(shouldNotify(newer, '6.59.0', NOW)).toBe(false);
    expect(shouldNotify(cleanUpdateState({}), '6.58.0', NOW)).toBe(false);
  });

  it('“Remind me later” quiets it for a day', () => {
    const later = snoozed(newer, NOW);
    expect(later.snoozedUntil).toBe(NOW + SNOOZE_MILLISECONDS);
    expect(shouldNotify(later, '6.58.0', NOW + 1000)).toBe(false);
    expect(shouldNotify(later, '6.58.0', NOW + SNOOZE_MILLISECONDS + 1)).toBe(true);
  });

  it('“Skip this version” quiets that version only, and ends a snooze', () => {
    const skip = skipped(snoozed(newer, NOW), '6.59.0');
    expect(skip.snoozedUntil).toBe(0);
    expect(shouldNotify(skip, '6.58.0', NOW)).toBe(false);
    expect(shouldNotify({ ...skip, latest: '6.60.0' }, '6.58.0', NOW)).toBe(true);
    expect(skipped(newer, 'nonsense').skipped).toBe('');
  });
});

describe('the sources', () => {
  it('are GitHub’s, unless the tests point them at this computer', () => {
    expect(updateSources(undefined)).toBe(DEFAULT_SOURCES);
    expect(DEFAULT_SOURCES.manifest).toBe('https://raw.githubusercontent.com/maxiikk/tabazing/master/manifest.json');
    expect(updateSources('http://127.0.0.1:4321/')).toEqual({ manifest: 'http://127.0.0.1:4321/manifest.json', changelog: 'http://127.0.0.1:4321/CHANGELOG.md', archive: 'http://127.0.0.1:4321/archive.zip' });
    for (const base of ['https://evil.example', 'http://example.com', 'http://127.0.0.1.example.com', 'http://user@localhost/', 'file:///c:/', 'http://localhost/?x=1', 42]) {
      expect(isLocalBase(base), String(base)).toBe(false);
      expect(updateSources(base)).toBe(DEFAULT_SOURCES);
    }
  });
});

describe('checkRemote', () => {
  const sources = updateSources('http://127.0.0.1:1');

  it('reads the version and keeps the ETag; the next look sends it and a 304 keeps what it knew', async () => {
    const fetch = vi.fn(async () => answer(200, JSON.stringify({ name: 'x', version: '6.59.0' }), { etag: 'W/"abc"' }));
    const first = await checkRemote({ fetch, sources, state: {}, now: NOW });
    expect(first).toMatchObject({ latest: '6.59.0', etag: 'W/"abc"', checked: NOW, error: '' });
    expect(fetch.mock.calls[0][0]).toBe(sources.manifest);
    expect(fetch.mock.calls[0][1]).toMatchObject({ headers: {}, credentials: 'omit' });
    fetch.mockImplementation(async () => answer(304));
    const second = await checkRemote({ fetch, sources, state: first, now: NOW + 5 });
    expect(fetch.mock.calls[1][1].headers).toEqual({ 'If-None-Match': 'W/"abc"' });
    expect(second).toMatchObject({ latest: '6.59.0', etag: 'W/"abc"', checked: NOW + 5, error: '' });
  });

  it('offline: no request at all; a failed request, a server error or a bad manifest: said, what it knew kept', async () => {
    const known = { latest: '6.59.0', etag: '"e"' };
    const fetch = vi.fn();
    expect(await checkRemote({ fetch, sources, state: known, online: false, now: NOW })).toMatchObject({ latest: '6.59.0', error: 'offline' });
    expect(fetch).not.toHaveBeenCalled();
    expect(await checkRemote({ fetch: async () => { throw new TypeError('Failed to fetch'); }, sources, state: known, now: NOW })).toMatchObject({ latest: '6.59.0', error: 'offline', checked: NOW });
    expect(await checkRemote({ fetch: async () => answer(500), sources, state: known, now: NOW })).toMatchObject({ latest: '6.59.0', error: 'http' });
    expect(await checkRemote({ fetch: async () => answer(200, '<html>'), sources, state: known, now: NOW })).toMatchObject({ latest: '6.59.0', error: 'invalid' });
    expect(await checkRemote({ fetch: async () => answer(200, '{"version":"soon"}'), sources, state: known, now: NOW })).toMatchObject({ error: 'invalid' });
  });

  it('gives up after the timeout', async () => {
    vi.useFakeTimers();
    try {
      const fetch = (url, { signal }) => new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
      const looking = checkRemote({ fetch, sources, state: {}, now: NOW, timeout: 1000 });
      await vi.advanceTimersByTimeAsync(1000);
      expect(await looking).toMatchObject({ error: 'offline' });
    } finally { vi.useRealTimers(); }
  });
});

describe('how each install updates', () => {
  it('only an unpacked copy (development) updates from GitHub; every other kind through its store', () => {
    expect(isStoreInstall('development')).toBe(false);
    for (const type of ['normal', 'admin', 'sideload', 'other', undefined]) expect(isStoreInstall(type)).toBe(true);
  });

  it('installRoute: the store; else the helper; else the folder (not in Firefox); else by hand', () => {
    expect(installRoute({ installType: 'normal', helper: true, folder: true })).toBe('store');
    expect(installRoute({ installType: 'development', helper: true, folder: true })).toBe('helper');
    expect(installRoute({ installType: 'development', folder: true })).toBe('folder');
    expect(installRoute({ installType: 'development', folder: true, firefox: true })).toBe('manual');
    expect(installRoute({ installType: 'development' })).toBe('manual');
    for (const route of ['store', 'helper', 'folder', 'manual']) expect(ROUTE_STEPS[route].slice(0, 2)).toEqual(['check', 'backup']);
  });
});

describe('the helper', () => {
  it('knows three commands', () => {
    expect(HELPER_COMMANDS).toEqual(['status', 'pull', 'version']);
  });

  it('nativeErrorCode reads the browsers’ messages', () => {
    expect(nativeErrorCode('Specified native messaging host not found.')).toBe('not-installed');
    expect(nativeErrorCode('No such native application com.maxiikk.windowful_tabs')).toBe('not-installed');
    expect(nativeErrorCode('Access to the specified native messaging host is forbidden.')).toBe('forbidden');
    expect(nativeErrorCode('Error when communicating with the native messaging host.')).toBe('failed');
  });

  it('helperAnswer checks what came back', () => {
    expect(helperAnswer(null)).toEqual({ ok: false, error: 'failed', detail: '' });
    expect(helperAnswer({ ok: false, error: 'local-changes', detail: 'M utils/a.js' })).toEqual({ ok: false, error: 'local-changes', detail: 'M utils/a.js' });
    expect(helperAnswer({ ok: false, error: 'rm -rf' }).error).toBe('failed');
    expect(helperAnswer({ ok: true, version: '6.59.0', branch: 'master', changed: ['a.js', 3], before: 'abc', after: 'def' }))
      .toMatchObject({ ok: true, version: '6.59.0', branch: 'master', changed: ['a.js'], before: 'abc', after: 'def' });
    expect(helperAnswer({ ok: true, version: '<b>' }).version).toBe('');
  });

  it('the install command names this copy’s id, and nothing that isn’t one', () => {
    expect(helperInstallCommand({ id: 'abcdefghijklmnopabcdefghijklmnop', platform: 'win' })).toBe('powershell -NoProfile -ExecutionPolicy Bypass -File native-host\\install.ps1 -ExtensionId abcdefghijklmnopabcdefghijklmnop');
    expect(helperInstallCommand({ id: 'tabazing@maxiikk.github.io', platform: 'mac' })).toBe('sh native-host/install.sh tabazing@maxiikk.github.io');
    expect(helperInstallCommand({ id: 'x; rm -rf ~', platform: 'linux' })).toBe('sh native-host/install.sh ');
    expect(helperUninstallCommand('win')).toContain('uninstall.ps1');
    expect(helperUninstallCommand('linux')).toBe('sh native-host/uninstall.sh');
  });
});
