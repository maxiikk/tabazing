// tests/e2e/helpers/firefox-path.js: where `npm run test:firefox` finds a Firefox when none is installed (the
// ones `npx puppeteer browsers install firefox@stable` put in puppeteer's cache, the newest first).
import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cachedFirefoxes } from './e2e/helpers/firefox-path.js';

let cache = null;
afterEach(() => { if (cache) rmSync(cache, { recursive: true, force: true }); cache = null; });
// A puppeteer cache with these Firefox folders (`<platform>-<build id>`), each with its program where `program` says.
function cacheWith(folders, program) {
  cache = mkdtempSync(join(tmpdir(), 'windowful-tabs-cache-'));
  mkdirSync(join(cache, 'firefox', '.metadata'), { recursive: true });
  for (const folder of folders) {
    const path = join(cache, 'firefox', folder, ...program);
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, '');
  }
  return cache;
}

describe('cachedFirefoxes', () => {
  it('the Firefox programs in puppeteer’s cache, the newest first (161 before 140, not as text)', () => {
    cacheWith(['win64-stable_140.0.4', 'win64-stable_161.0', 'win64-stable_99.0'], ['core', 'firefox.exe']);
    expect(cachedFirefoxes(cache, 'win32')).toEqual(['161.0', '140.0.4', '99.0'].map((version) => join(cache, 'firefox', `win64-stable_${version}`, 'core', 'firefox.exe')));
  });

  it('each platform’s place for the program; a folder without it is left out', () => {
    cacheWith(['linux-stable_150.0', 'linux-stable_151.0'], ['firefox', 'firefox']);
    rmSync(join(cache, 'firefox', 'linux-stable_151.0', 'firefox', 'firefox'));
    expect(cachedFirefoxes(cache, 'linux')).toEqual([join(cache, 'firefox', 'linux-stable_150.0', 'firefox', 'firefox')]);
    expect(cachedFirefoxes(cache, 'darwin')).toEqual([]);
  });

  it('no cache, or a platform it doesn’t know: none', () => {
    expect(cachedFirefoxes(join(tmpdir(), 'windowful-tabs-no-such-cache'), 'win32')).toEqual([]);
    cacheWith(['win64-stable_161.0'], ['core', 'firefox.exe']);
    expect(cachedFirefoxes(cache, 'aix')).toEqual([]);
  });
});
