// Packs the extension for the Chrome Web Store (`npm run chrome`): dist/windowful-tabs-chrome-<version>.zip, the folder's
// files Chrome loads (scripts/firefox.js PARTS) as they are, manifest.json at its root. What is there for development only
// (the tests, the scripts, store/ with the stores' texts and pictures, node_modules) stays out.
import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipFiles } from '../utils/zip.js';
import { ROOT, PARTS } from './firefox.js';

const filesUnder = (path) => (statSync(path).isDirectory() ? readdirSync(path).flatMap((name) => filesUnder(join(path, name))) : [path]);

/** The package's files: [{ name (its path in the zip), path (on disk) }]. */
export function packageFiles() {
  return PARTS.flatMap((part) => filesUnder(join(ROOT, part))).map((path) => ({ name: relative(ROOT, path).split(sep).join('/'), path }));
}

/** Writes the zip; resolves to its path. */
export function build() {
  const { version } = JSON.parse(readFileSync(join(ROOT, 'manifest.json'), 'utf8'));
  mkdirSync(join(ROOT, 'dist'), { recursive: true });
  const zipPath = join(ROOT, 'dist', `windowful-tabs-chrome-${version}.zip`);
  writeFileSync(zipPath, zipFiles(packageFiles().map(({ name, path }) => ({ name, data: readFileSync(path) }))));
  return zipPath;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) console.log('Written:', relative(ROOT, build()));
