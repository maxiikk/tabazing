// scripts/changelog.js (`npm run changelog`): CHANGELOG.md (Keep a Changelog) read into utils/changelog.js, the notes
// "What’s new" shows. The file must be what the script writes now, and the format's mistakes are caught, by line.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseChangelog, changelogModule, changelogFile, KINDS, RELEASE_COUNT, ROOT } from '../../scripts/changelog.js';
import { RELEASES } from '../../utils/changelog.js';
import { compareVersions } from '../../utils/releases.js';

const read = (path) => readFileSync(join(ROOT, path), 'utf8');
const changelog = (...lines) => ['# Changelog', '', 'All notable changes.', '', ...lines].join('\n');

describe('utils/changelog.js', () => {
  it('is what the script writes from CHANGELOG.md (run `npm run changelog` if this fails)', () => {
    expect(read('utils/changelog.js').replace(/\r\n/g, '\n')).toBe(changelogFile());
  });
  it('holds the latest releases, newest first, released ones only', () => {
    expect(RELEASES.length).toBe(Math.min(RELEASE_COUNT, parseChangelog(read('CHANGELOG.md')).length));
    for (let i = 1; i < RELEASES.length; i++) expect(compareVersions(RELEASES[i - 1].version, RELEASES[i].version)).toBe(1);
    expect(RELEASES.map((release) => release.version)).not.toContain('Unreleased');
  });
  it('has the notes of the version in manifest.json (each version is recorded in CHANGELOG.md)', () => {
    expect(RELEASES[0].version).toBe(JSON.parse(read('manifest.json')).version);
  });
  it('every release has a day and changes of a known kind', () => {
    for (const release of RELEASES) {
      expect(release.date, release.version).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      for (const section of release.sections) {
        if ('kind' in section) expect(KINDS, release.version).toContain(section.kind);
        expect(section.items.length, release.version).toBeGreaterThan(0);
      }
    }
  });
});

describe('parseChangelog', () => {
  it('reads each release: its version, day and changes by kind; Unreleased, the title and the link references are left out', () => {
    const releases = parseChangelog(changelog(
      '## [Unreleased]', '', '### Added', '', '- Not released yet.', '',
      '## [6.25.0] - 2026-11-28', '', '### Added', '', '- Workspaces keep their tabs.', '- What’s new.', '', '### Fixed', '', '- A fix.', '',
      '## [6.24.1] - 2026-11-27', '', '### Changed', '', '- Faster.', '',
      '[6.25.0]: https://github.com/x/y/compare/a...HEAD', '[6.24.1]: https://github.com/x/y/compare/b...a',
    ));
    expect(releases).toEqual([
      { version: '6.25.0', date: '2026-11-28', sections: [{ kind: 'added', items: ['Workspaces keep their tabs.', 'What’s new.'] }, { kind: 'fixed', items: ['A fix.'] }] },
      { version: '6.24.1', date: '2026-11-27', sections: [{ kind: 'changed', items: ['Faster.'] }] },
    ]);
  });

  it('a change with points under it is one item with them; deeper points nest too', () => {
    const [release] = parseChangelog(changelog(
      '## [7.0.0] - 2026-12-01', '', '### Added', '',
      '- Workspaces:', '  - members that stay', '  - chips by Open tabs', '    - with counts', '- Jump letters.',
      '* A star bullet', '    + a plus bullet under it, four spaces in', '\t- a tab in counts as four spaces',
    ));
    expect(release.sections).toEqual([{ kind: 'added', items: [
      { text: 'Workspaces:', items: ['members that stay', { text: 'chips by Open tabs', items: ['with counts'] }] },
      'Jump letters.',
      { text: 'A star bullet', items: ['a plus bullet under it, four spaces in', 'a tab in counts as four spaces'] },
    ] }]);
  });

  it('a change written over several lines is one line; so is an indented paragraph under it', () => {
    const [release] = parseChangelog(changelog(
      '## [7.0.0] - 2026-12-01', '### Fixed', '- A long change', 'that goes on here', '  and here.', '', '  A paragraph of it.', '- Next.',
    ));
    expect(release.sections[0].items).toEqual(['A long change that goes on here and here. A paragraph of it.', 'Next.']);
  });

  it('a kind written twice is one section; the sections come in Keep a Changelog’s order', () => {
    const [release] = parseChangelog(changelog(
      '## [7.0.0] - 2026-12-01', '### Security', '- s', '### Changed', '- c1', '### Added', '- a', '### changed', '- c2', '### Removed', '### Deprecated', '- d', '### Fixed', '- f',
    ));
    expect(release.sections).toEqual([
      { kind: 'added', items: ['a'] }, { kind: 'changed', items: ['c1', 'c2'] }, { kind: 'deprecated', items: ['d'] },
      { kind: 'fixed', items: ['f'] }, { kind: 'security', items: ['s'] }, // (Removed has nothing: left out)
    ]);
  });

  it('changes before any kind’s heading are a section of no kind, first', () => {
    const [release] = parseChangelog(changelog('## [1.12.1] - 2026-10-17', '', '- First version in this repository.', '### Fixed', '- f'));
    expect(release.sections).toEqual([{ items: ['First version in this repository.'] }, { kind: 'fixed', items: ['f'] }]);
  });

  it('takes Windows line ends, headings without brackets or with a note after the day, and orders the releases itself', () => {
    const releases = parseChangelog(changelog('## 6.9.0 - 2026-10-01', '### Added', '- old', '## [6.10.0] - 2026-10-02 [YANKED]', '### Added', '- new').replace(/\n/g, '\r\n'));
    expect(releases.map((release) => [release.version, release.date])).toEqual([['6.10.0', '2026-10-02'], ['6.9.0', '2026-10-01']]);
    expect(releases[0].sections[0].items).toEqual(['new']); // (no \r left on the line)
  });

  it('keeps the inline Markdown as written (the switcher draws it)', () => {
    const [release] = parseChangelog(changelog('## [7.0.0] - 2026-12-01', '### Added', '- **Bold**, `code` and [a link](https://x.com).'));
    expect(release.sections[0].items).toEqual(['**Bold**, `code` and [a link](https://x.com).']);
  });

  it.each([
    [['## 7.0.0', '### Added', '- x'], 5, 'a release’s heading reads'],
    [['## [7.0.0] 2026-12-01', '### Added', '- x'], 5, 'a release’s heading reads'],
    [['## [seven] - 2026-12-01'], 5, '"seven" isn’t a version'],
    [['## [7.0.0] - 2026-13-01'], 5, '2026-13-01 isn’t a date'],
    [['## [7.0.0] - 2026-12-01', '### Added', '- x', '## [7.0.0] - 2026-12-02'], 8, '7.0.0 is there twice'],
    [['## [7.0.0] - 2026-12-01', '### Improvements', '- x'], 6, '"Improvements" isn’t a kind of change'],
    [['## [7.0.0] - 2026-12-01', '#### Notes'], 6, 'a release holds "### Added"'],
    [['## [7.0.0] - 2026-12-01', '### Added', 'A paragraph, not a change.'], 7, 'each change is a "- " line'],
    [['## [7.0.0] - 2026-12-01', '### Added', '- x', '', 'After a blank line, not indented.'], 9, 'each change is a "- " line'],
  ])('stops at a mistake, naming its line: %j', (lines, lineNumber, why) => {
    expect(() => parseChangelog(changelog(...lines))).toThrow(`CHANGELOG.md:${lineNumber}: ${why}`);
  });

  it('what Unreleased holds isn’t checked: it is work in progress', () => {
    expect(parseChangelog(changelog('## [Unreleased]', '#### Draft', 'Some text.', '## [7.0.0] - 2026-12-01', '### Added', '- x'))).toHaveLength(1);
  });
});

describe('changelogModule', () => {
  it('a module of the newest RELEASE_COUNT releases, saying where it comes from', () => {
    const releases = Array.from({ length: RELEASE_COUNT + 5 }, (unused, i) => ({ version: `1.${RELEASE_COUNT + 5 - i}.0`, date: '2026-12-01', sections: [] }));
    const text = changelogModule(releases);
    expect(text).toMatch(/^\/\/ Generated by `npm run changelog` \(scripts\/changelog\.js\) from CHANGELOG\.md: never edit it by hand\./);
    const kept = JSON.parse(text.slice(text.indexOf('['), text.lastIndexOf(']') + 1));
    expect(kept).toEqual(releases.slice(0, RELEASE_COUNT));
    expect(text.endsWith('];\n')).toBe(true);
  });
});
