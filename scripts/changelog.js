// Writes utils/changelog.js from CHANGELOG.md (`npm run changelog`; `npm run i18n` runs it too): the notes of the latest
// releases, which "What’s new" in Windowful tabs shows (switcher.js showWhatsNew reads the module only then). Run it
// after recording a version in CHANGELOG.md; tests/scripts/changelog.test.js fails until you do.
//
// CHANGELOG.md follows Keep a Changelog 1.1.0: a "## [x.y.z] - YYYY-MM-DD" heading per release, its changes as "- "
// lines under "### Added", "### Changed", "### Deprecated", "### Removed", "### Fixed" and "### Security" (lines before
// any of these, as in the first release, are a section of no kind: shown without a heading). A line may go on over the
// next lines, and have points of its own (indented "- " lines under it): they stay with it. "## [Unreleased]", the text
// above the first release and the link references at the bottom are left out. Anything else (another heading, a
// release without its date, text that isn't part of a "- " line) is a mistake: it stops here, naming the line.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareVersions, isVersion } from '../utils/releases.js';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
/** Keep a Changelog's kinds of change, in the order a release lists them. */
export const KINDS = Object.freeze(['added', 'changed', 'deprecated', 'removed', 'fixed', 'security']);
/** How many releases utils/changelog.js keeps, the newest: "What’s new" shows at most six at a time. */
export const RELEASE_COUNT = 25;

const RELEASE_HEADING = /^##\s+\[?v?([^\]\s]+?)\]?\s+[-–—]\s+(\d{4})-(\d{2})-(\d{2})(\s.*)?$/; // (anything after the date: [YANKED])
const UNRELEASED_HEADING = /^##\s+\[?unreleased\]?\s*$/i;
const LINK_REFERENCE = /^\s{0,3}\[[^\]]+\]:\s*\S/;
const BULLET = /^(\s*)[-*+]\s+(.*)$/;
// How far a line is indented, a tab counting as four spaces.
const indentOf = (line) => /^\s*/.exec(line)[0].replace(/\t/g, '    ').length;

/**
 * Every release in a Keep a Changelog file, newest first: [{ version, date, sections: [{ kind, items }] }], the sections
 * in KINDS' order (a kind written twice in a release is one section), after the one of no kind ({ items }) if there is
 * one. An item is the line's text (inline Markdown, as written); one with points under it is { text, items }. Throws on
 * what doesn't follow the format.
 */
export function parseChangelog(markdown) {
  const releases = [];
  const versions = new Set();
  let skipping = true;   // before the first release, or in Unreleased: nothing is kept
  let sections = null;   // the sections of the release the lines are in, so far: kind -> items
  let items = null;      // the items of the section the lines go into now
  let open = [];         // the items a line can still belong to, outermost first: [{ indent, item }]
  let afterBlank = false;
  markdown.replace(/\r\n?/g, '\n').split('\n').forEach((line, index) => {
    const fail = (why) => { throw new Error(`CHANGELOG.md:${index + 1}: ${why}`); };
    if (!line.trim()) { afterBlank = true; return; }
    const blankBefore = afterBlank;
    afterBlank = false;
    if (/^##(\s|$)/.test(line)) {
      open = [];
      if (UNRELEASED_HEADING.test(line)) { skipping = true; return; }
      const heading = RELEASE_HEADING.exec(line);
      if (!heading) fail('a release’s heading reads "## [x.y.z] - YYYY-MM-DD"');
      const [, version, year, month, day] = heading;
      if (!isVersion(version)) fail(`"${version}" isn’t a version (x.y.z)`);
      if (versions.has(version)) fail(`${version} is there twice`);
      if (!(+month >= 1 && +month <= 12 && +day >= 1 && +day <= 31)) fail(`${year}-${month}-${day} isn’t a date`);
      versions.add(version);
      items = [];
      sections = new Map([['', items]]); // (the changes before any "### …")
      releases.push({ version, date: `${year}-${month}-${day}`, sections });
      skipping = false;
      return;
    }
    if (skipping) return; // (the file's title and introduction, and what Unreleased holds)
    if (LINK_REFERENCE.test(line)) { open = []; return; } // "[6.24.1]: https://github.com/…/compare/…", at the bottom
    if (line.startsWith('#')) {
      open = [];
      const kind = line.startsWith('### ') ? line.slice(4).trim().toLowerCase() : '';
      if (!kind) fail('a release holds "### Added" (Changed, Fixed…) headings, and no other');
      if (!KINDS.includes(kind)) fail(`"${line.slice(4).trim()}" isn’t a kind of change: Added, Changed, Deprecated, Removed, Fixed or Security`);
      if (!sections.has(kind)) sections.set(kind, []);
      items = sections.get(kind);
      return;
    }
    const bullet = BULLET.exec(line);
    if (bullet) {
      const indent = indentOf(line);
      while (open.length && open[open.length - 1].indent >= indent) open.pop();
      const item = { text: bullet[2].trim(), items: [] };
      (open.length ? open[open.length - 1].item.items : items).push(item);
      open.push({ indent, item });
      return;
    }
    // The line before goes on here: right below it, or indented below it after a blank line (Markdown's own rules).
    if (open.length && (!blankBefore || indentOf(line) > 0)) {
      const item = open[open.length - 1].item;
      item.text += ' ' + line.trim();
      return;
    }
    fail('each change is a "- " line (text of its own isn’t shown anywhere)');
  });
  const shape = (item) => (item.items.length ? { text: item.text, items: item.items.map(shape) } : item.text);
  return releases
    .map(({ version, date, sections: kinds }) => ({
      version, date,
      sections: ['', ...KINDS].filter((kind) => kinds.has(kind) && kinds.get(kind).length).map((kind) => ({ ...(kind ? { kind } : {}), items: kinds.get(kind).map(shape) })),
    }))
    .sort((first, second) => compareVersions(second.version, first.version));
}

/** The text of utils/changelog.js for these releases (parseChangelog's): the newest RELEASE_COUNT of them. */
export function changelogModule(releases) {
  return `// Generated by \`npm run changelog\` (scripts/changelog.js) from CHANGELOG.md: never edit it by hand.
// The notes of the latest releases, newest first, for "What’s new" (switcher.js showWhatsNew reads it only then).
export const RELEASES = ${JSON.stringify(releases.slice(0, RELEASE_COUNT), null, 2)};
`;
}

/** The text utils/changelog.js should have now, from CHANGELOG.md. */
export const changelogFile = () => changelogModule(parseChangelog(readFileSync(join(ROOT, 'CHANGELOG.md'), 'utf8')));

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  writeFileSync(join(ROOT, 'utils', 'changelog.js'), changelogFile());
  console.log('utils/changelog.js');
}
