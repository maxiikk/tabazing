// store/: what the Chrome Web Store and Firefox Add-ons are given (the listings, the privacy policy, the permissions'
// reasons), kept true to the extension: each listing within the stores' limits, every permission named in the policy
// and its reasons, the policy's page made from its Markdown, the screenshots at the stores' sizes, and none of it
// packed into the extension.
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, PARTS, firefoxManifest } from '../../scripts/firefox.js';
import { packageFiles } from '../../scripts/chrome.js';
import { SOURCE, PAGE, pageOf, inline } from '../../scripts/privacy-policy.js';

const LANGUAGES = ['en', 'el', 'de', 'it', 'fr', 'es', 'ru', 'ar', 'he', 'ro'];
const MANIFEST = JSON.parse(readFileSync(join(ROOT, 'manifest.json'), 'utf8'));
const read = (path) => readFileSync(join(ROOT, path), 'utf8').replace(/\r\n/g, '\n');
const length = (text) => [...text].length;

function listing(language) {
  const text = read(`store/listing/${language}.md`);
  const section = (heading) => new RegExp(`^## ${heading}\\n\\n([\\s\\S]*?)\\s*(?=^## |(?![\\s\\S]))`, 'm').exec(text)?.[1].trim();
  return { text, name: /^# (.+)$/m.exec(text)?.[1], short: section('Short description'), summary: section('Summary'), description: section('Description') };
}

describe('the store listings', () => {
  it.each(LANGUAGES)('%s: has every part, within the stores’ limits', (language) => {
    const { name, short, summary, description } = listing(language);
    expect(name).toBe('Windowful tabs');
    expect(length(short)).toBeGreaterThan(40);
    expect(length(short)).toBeLessThanOrEqual(132);
    expect(length(summary)).toBeGreaterThan(80);
    expect(length(summary)).toBeLessThanOrEqual(250);
    expect(length(description)).toBeGreaterThan(2000);
    expect(length(description)).toBeLessThanOrEqual(16000);
  });

  it.each(LANGUAGES)('%s: the short description is the manifest’s, as the Chrome Web Store shows it', (language) => {
    const dictionary = JSON.parse(read(`dictionaries/${language}.json`));
    expect(listing(language).short).toBe(dictionary.extensionDescription);
  });

  it.each(LANGUAGES)('%s: is written cleanly (’ rather than \', nothing garbled)', (language) => {
    const { text } = listing(language);
    expect(text).not.toContain("'");
    expect(text).not.toMatch(/\?(?=\p{L})|\uFFFD|Ã.|â€/u);
  });

  it.each(LANGUAGES)('%s: links the privacy policy', (language) => {
    expect(listing(language).description).toContain('https://github.com/maxiikk/tabazing/blob/master/store/privacy-policy.md');
  });
});

const permissionsOf = (manifest) => [...new Set([
  ...(manifest.permissions ?? []), ...(manifest.optional_permissions ?? []),
  ...(manifest.host_permissions ?? []), ...(manifest.optional_host_permissions ?? []),
])];
const EVERY_PERMISSION = [...new Set([...permissionsOf(MANIFEST), ...permissionsOf(firefoxManifest(MANIFEST))])];

describe('the privacy policy', () => {
  const policy = read('store/privacy-policy.md');

  it.each(EVERY_PERMISSION)('names the permission %s', (permission) => {
    expect(policy).toContain(`\`${permission}\``);
  });

  it('gives a way to reach us', () => {
    expect(policy).toContain('https://github.com/maxiikk/tabazing/issues');
  });

  it('has its page made from the Markdown (npm run store:privacy)', () => {
    expect(readFileSync(PAGE, 'utf8').replace(/\r\n/g, '\n')).toBe(pageOf(readFileSync(SOURCE, 'utf8')));
  });

  it('escapes what it shows, and links what it links', () => {
    expect(inline('a <b> & `<all_urls>` [text](https://example.com) <https://example.org>')).toBe(
      'a &lt;b&gt; &amp; <code>&lt;all_urls&gt;</code> <a href="https://example.com">text</a> <a href="https://example.org">https://example.org</a>');
  });
});

describe('the permissions’ reasons', () => {
  const reasons = read('store/permissions.md');

  it.each(EVERY_PERMISSION)('gives one for %s', (permission) => {
    expect(reasons).toContain(`\`${permission}\``);
  });
});

describe('the screenshots (npm run store:screenshots)', () => {
  const titles = JSON.parse(read('scripts/store-demo-pages.json'));
  const sizeOf = (path) => { const header = readFileSync(join(ROOT, path)); return [header.readUInt32BE(16), header.readUInt32BE(20)]; };
  const SHOTS = ['01-switcher', '02-palette', '03-accessibility', '04-media-downloader', '05-photo-editor', '06-download-manager', '07-settings-storage'];

  it.each(LANGUAGES)('%s: the demo pages have every title, written cleanly', (language) => {
    expect(Object.keys(titles[language])).toEqual(Object.keys(titles.en));
    for (const title of Object.values(titles[language])) {
      expect(title).not.toContain("'");
      expect(title).not.toMatch(/\?(?=\p{L})|\uFFFD|Ã.|â€/u);
    }
  });

  it.each(LANGUAGES)('%s: every shot at 1280 × 800, the promo tiles at theirs', (language) => {
    for (const shot of SHOTS) expect(sizeOf(`store/screenshots/${language}/${shot}.png`)).toEqual([1280, 800]);
    expect(sizeOf(`store/screenshots/${language}/promo-small-440x280.png`)).toEqual([440, 280]);
    expect(sizeOf(`store/screenshots/${language}/promo-marquee-1400x560.png`)).toEqual([1400, 560]);
  });

  it('has the store icon at 128 × 128', () => {
    expect(sizeOf('store/screenshots/icon-128.png')).toEqual([128, 128]);
  });
});

describe('packaging', () => {
  it('packs only what the extension loads: not store/, the tests, the scripts or the helper', () => {
    expect(PARTS).not.toContain('store');
    expect(PARTS).not.toContain('native-host');
    const names = packageFiles().map(({ name }) => name);
    expect(names).toContain('manifest.json');
    expect(names).toContain('_locales/en/messages.json');
    expect(names.filter((name) => /^(store|tests|scripts|native-host|node_modules|dist)\//.test(name))).toEqual([]);
  });

  it('packs every file the manifest names', () => {
    const names = new Set(packageFiles().map(({ name }) => name));
    const named = [MANIFEST.background.service_worker, ...Object.values(MANIFEST.icons), ...MANIFEST.content_scripts.flatMap((script) => script.js ?? [])];
    expect(named.filter((name) => !names.has(name))).toEqual([]);
    expect(named.every((name) => existsSync(join(ROOT, name)))).toBe(true);
  });
});
