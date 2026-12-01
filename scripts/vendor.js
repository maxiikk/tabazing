// Copies the outside code the extension runs into utils/vendor/ (`npm run vendor`, after updating these packages with npm):
//   mediabunny.js              Mediabunny (MPL-2.0): reads, writes and converts media files (utils/convert.js);
//   mediabunny.worker.js       its worker, loaded from the extension (the policy refuses the blob: one it would make);
//   mp3-encoder.js             @mediabunny/mp3-encoder (MPL-2.0): LAME in WebAssembly, for converting to MP3;
//   mp3-encoder.worker.js      the worker that runs LAME (likewise);
// and next to them their licenses (LAME's LGPL included). The extension has no build step: these are the packages'
// own self-contained bundles, only the encoder's `import … from 'mediabunny'` pointed at the copy next to it.
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const OUT = join(ROOT, 'utils', 'vendor');
const MEDIABUNNY = join(ROOT, 'node_modules', 'mediabunny');
const MP3_ENCODER = join(ROOT, 'node_modules', '@mediabunny', 'mp3-encoder');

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
  };
}

export function vendor() {
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  for (const [name, contents] of Object.entries(vendorFiles())) writeFileSync(join(OUT, name), contents);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  vendor();
  console.log('Written:', relative(ROOT, OUT));
}
