// Copies the outside code the extension runs into utils/vendor/ (`npm run vendor`, after updating these packages with npm):
//   mediabunny.js              Mediabunny (MPL-2.0): reads, writes and converts media files (utils/convert.js);
//   mediabunny.worker.js       its worker, loaded from the extension (the policy refuses the blob: one it would make);
//   mp3-encoder.js             @mediabunny/mp3-encoder (MPL-2.0): LAME in WebAssembly, for converting to MP3;
//   mp3-encoder.worker.js      the worker that runs LAME (likewise);
//   weather-icons/<name>.svg   Meteocons (@bybas/weather-icons, MIT): the weather's pictures, moving (SMIL), only those
//                              utils/weather.js names; weather-icons/still/<name>.svg the same standing still;
//   axe.min.js                 axe-core (MPL-2.0, Deque Systems): the accessibility rules the Accessibility check runs;
//   acorn.js                   Acorn (MIT): a JavaScript parser, for the Site CSS & JS editor's syntax errors (no eval);
//   gifenc.js                  gifenc (MIT, Matt DesLauriers): GIF writing and palettes, for the Media studio's GIF maker;
//   faker.js                   @faker-js/faker (MIT): names, addresses, companies, colours and cards for the Form filler,
//                              a classic script (globalThis.__tabazingFaker) bundled here by esbuild with only its locales'
//                              sections that utils/form-data.js reads;
// and next to them their licenses (LAME's LGPL and axe-core's third-party notices included). The extension has no build step: these are the packages'
// own self-contained bundles, only the encoder's `import … from 'mediabunny'` pointed at the copy next to it (and faker, which has none, bundled).
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';
import * as fakerPackage from '@faker-js/faker';
import { WEATHER_ICONS } from '../utils/weather.js';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const OUT = join(ROOT, 'utils', 'vendor');
const MEDIABUNNY = join(ROOT, 'node_modules', 'mediabunny');
const MP3_ENCODER = join(ROOT, 'node_modules', '@mediabunny', 'mp3-encoder');
const WEATHER = join(ROOT, 'node_modules', '@bybas', 'weather-icons');
const AXE = join(ROOT, 'node_modules', 'axe-core');
const ACORN = join(ROOT, 'node_modules', 'acorn');
const GIFENC = join(ROOT, 'node_modules', 'gifenc');
const FAKER = join(ROOT, 'node_modules', '@faker-js', 'faker');
// The Form filler's locales, each faker's over English (as faker's own fakerDE…), and the sections of them it reads: all
// (null), the keys named, or all but those under `drop` (patterns refer to other keys of their section).
const FAKER_LOCALES = { 'en-US': ['en_US', 'en'], 'en-GB': ['en_GB', 'en'], 'el-GR': ['el', 'en'], 'de-DE': ['de', 'en'], 'fr-FR': ['fr', 'en'], 'es-ES': ['es', 'en'], 'it-IT': ['it', 'en'] };
const FAKER_SECTIONS = {
  person: { drop: ['bio_part', 'bio_pattern', 'bio_supporter', 'western_zodiac_sign', 'gender', 'sex', 'suffix'] },
  location: { drop: ['language', 'continent', 'country', 'time_zone', 'country_code'] },
  company: null, color: ['human'], phone_number: ['area_code'],
};

const read = (path) => readFileSync(path, 'utf8');
const version = (folder) => JSON.parse(read(join(folder, 'package.json'))).version;

/** The files to write: { name: contents }. */
export function vendorFiles() {
  const encoder = read(join(MP3_ENCODER, 'dist', 'bundles', 'mediabunny-mp3-encoder.min.mjs'));
  const importPattern = /(from\s*)(["'])mediabunny\2/g;
  if (!importPattern.test(encoder)) throw new Error('@mediabunny/mp3-encoder no longer imports mediabunny: check its bundle');
  const lameLicense = join(MP3_ENCODER, 'licenses', 'lame');
  return {
    'mediabunny.js': read(join(MEDIABUNNY, 'dist', 'bundles', 'mediabunny.min.mjs')),
    'mediabunny.worker.js': read(join(MEDIABUNNY, 'dist', 'bundles', 'mediabunny.worker.js')),
    'mediabunny.LICENSE': `Mediabunny ${version(MEDIABUNNY)} (https://github.com/Vanilagy/mediabunny)\n\n${read(join(MEDIABUNNY, 'LICENSE'))}`,
    'mp3-encoder.js': encoder.replace(importPattern, '$1$2./mediabunny.js$2'),
    'mp3-encoder.worker.js': read(join(MP3_ENCODER, 'dist', 'bundles', 'mediabunny-mp3-encoder.worker.js')),
    'mp3-encoder.LICENSE': [
      `@mediabunny/mp3-encoder ${version(MP3_ENCODER)} (https://github.com/Vanilagy/mediabunny/tree/main/packages/mp3-encoder)`,
      read(join(MP3_ENCODER, 'LICENSE')),
      'It contains LAME (https://lame.sourceforge.io), compiled to WebAssembly, under these terms:',
      read(join(lameLicense, 'LICENSE')),
      read(join(lameLicense, 'COPYING')),
    ].join('\n\n'),
    'axe.min.js': read(join(AXE, 'axe.min.js')),
    'axe.LICENSE': [
      `axe-core ${version(AXE)} by Deque Systems (https://github.com/dequelabs/axe-core)`,
      read(join(AXE, 'LICENSE')),
      read(join(AXE, 'LICENSE-3RD-PARTY.txt')),
    ].join('\n\n'),
    'acorn.js': read(join(ACORN, 'dist', 'acorn.js')),
    'acorn.LICENSE': `Acorn ${version(ACORN)} (https://github.com/acornjs/acorn)\n\n${read(join(ACORN, 'LICENSE'))}`,
    'gifenc.js': read(join(GIFENC, 'dist', 'gifenc.esm.js')).replace(/\n\/\/# sourceMappingURL=.*\s*$/, '\n'),
    'gifenc.LICENSE': `gifenc ${version(GIFENC)} (https://github.com/mattdesl/gifenc)\n\n${read(join(GIFENC, 'LICENSE.md'))}`,
    'faker.js': fakerBundle(),
    'faker.LICENSE': `@faker-js/faker ${version(FAKER)} (https://github.com/faker-js/faker)\n\n${read(join(FAKER, 'LICENSE'))}`,
    ...weatherIcons(),
  };
}

// Faker's code with only the definitions FAKER_SECTIONS names, as a classic script: globalThis.__tabazingFaker = { Faker, locales }
// (a locale's definitions, most specific first, for `new Faker({ locale })`).
function fakerBundle() {
  const names = [...new Set(Object.values(FAKER_LOCALES).flat())];
  const definitions = Object.fromEntries(names.map((name) => [name, Object.fromEntries(Object.entries(FAKER_SECTIONS).flatMap(([section, keys]) => {
    const all = fakerPackage[name][section];
    if (!all) return [];
    const kept = !keys ? all : Array.isArray(keys) ? Object.fromEntries(keys.filter((key) => key in all).map((key) => [key, all[key]]))
      : Object.fromEntries(Object.entries(all).filter(([key]) => !keys.drop.includes(key)));
    return Object.keys(kept).length ? [[section, kept]] : [];
  }))]));
  const entry = `import { Faker } from '@faker-js/faker';
const definitions = ${JSON.stringify(definitions)};
const chains = ${JSON.stringify(FAKER_LOCALES)};
globalThis.__tabazingFaker = Object.freeze({ Faker, locales: Object.fromEntries(Object.entries(chains).map(([id, chain]) => [id, chain.map((name) => definitions[name])])) });
`;
  const { outputFiles } = buildSync({
    stdin: { contents: entry, resolveDir: ROOT, loader: 'js' }, bundle: true, minify: true, format: 'iife', target: 'es2022', charset: 'utf8', legalComments: 'none', write: false,
    banner: { js: `// @faker-js/faker ${version(FAKER)} (MIT, https://github.com/faker-js/faker), bundled by scripts/vendor.js: see faker.LICENSE` },
  });
  return outputFiles[0].text;
}

// Each picture as it moves, and standing still (the design's copy, its indentation dropped): for Settings -> Animations off.
function weatherIcons() {
  const files = { 'weather-icons/LICENSE': `Meteocons ${version(WEATHER)} by Bas Milius (https://github.com/basmilius/weather-icons)\n\n${read(join(WEATHER, 'LICENSE'))}` };
  for (const name of WEATHER_ICONS) {
    files[`weather-icons/${name}.svg`] = read(join(WEATHER, 'production', 'fill', 'all', `${name}.svg`));
    files[`weather-icons/still/${name}.svg`] = read(join(WEATHER, 'design', 'fill', 'export', `wi_${name}.svg`)).replace(/>\s+</g, '><').trim();
  }
  return files;
}

export function vendor() {
  rmSync(OUT, { recursive: true, force: true });
  for (const [name, contents] of Object.entries(vendorFiles())) {
    mkdirSync(dirname(join(OUT, name)), { recursive: true });
    writeFileSync(join(OUT, name), contents);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  vendor();
  console.log('Written:', relative(ROOT, OUT));
}
