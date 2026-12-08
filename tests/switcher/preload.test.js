// The switcher's page names every module switcher.js imports, however indirectly, as a modulepreload: the browser then
// reads them all at once, alongside switcher.js, instead of one level of imports after another (ten deep), which kept
// the page waiting before its first cards (and the prepared overlay before it was ready).
import { it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname, relative, sep } from 'node:path';
import { parseAst } from 'rollup/parseAst';

// Every module `entry` imports statically, directly or not, and itself, as paths from the root.
function staticImports(entry) {
  const seen = new Set();
  const visit = (file) => {
    if (seen.has(file) || file.endsWith('.json')) return;
    seen.add(file);
    for (const node of parseAst(readFileSync(file, 'utf8')).body) {
      if ((node.type === 'ImportDeclaration' || node.type === 'ExportNamedDeclaration' || node.type === 'ExportAllDeclaration') && node.source) visit(resolve(dirname(file), node.source.value));
    }
  };
  visit(resolve(entry));
  return [...seen].map((file) => relative(process.cwd(), file).split(sep).join('/'));
}

it('markup/switcher.html preloads switcher.js first, then every module it imports, and nothing else', () => {
  const html = readFileSync('markup/switcher.html', 'utf8');
  const preloaded = [...html.matchAll(/<link rel="modulepreload" href="\.\.\/([^"]+)">/g)].map((match) => match[1]);
  const [own, ...imported] = staticImports('switcher.js');
  expect(imported.length).toBeGreaterThan(20); // (the scan finds its modules)
  expect(preloaded).toEqual([own, ...imported.sort()]);
});
