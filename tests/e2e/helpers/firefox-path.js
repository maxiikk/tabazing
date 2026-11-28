// Where `npm run test:firefox` finds Firefox (firefox.js): FIREFOX_PATH, else the Firefox installed in the usual place on
// Windows, macOS and Linux, else the newest one in puppeteer's cache (`npx puppeteer browsers install firefox@stable`).
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const INSTALLED = ['C:/Program Files/Mozilla Firefox/firefox.exe', '/Applications/Firefox.app/Contents/MacOS/firefox', '/usr/bin/firefox'];
// Where a Firefox puppeteer installed keeps its program, below its folder (@puppeteer/browsers: `<platform>-<build id>`).
const CACHED_PROGRAM = { win32: ['core', 'firefox.exe'], darwin: ['Firefox.app', 'Contents', 'MacOS', 'firefox'], linux: ['firefox', 'firefox'] };

/** The Firefox programs in puppeteer's cache, the newest first. */
export function cachedFirefoxes(cache = process.env.PUPPETEER_CACHE_DIR || join(homedir(), '.cache', 'puppeteer'), platform = process.platform) {
  const folder = join(cache, 'firefox');
  const program = CACHED_PROGRAM[platform];
  if (!program || !existsSync(folder)) return [];
  const version = (name) => name.slice(name.lastIndexOf('_') + 1); // win64-stable_161.0 -> 161.0
  return readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => entry.name)
    .sort((one, other) => version(other).localeCompare(version(one), 'en', { numeric: true }))
    .map((name) => join(folder, name, ...program))
    .filter((path) => existsSync(path));
}

/** The Firefox to test in, or undefined when there is none. */
export const findFirefox = () => [process.env.FIREFOX_PATH, ...INSTALLED].find((path) => path && existsSync(path)) || cachedFirefoxes()[0];
