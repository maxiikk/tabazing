// utils/releases.js: which version is newer (semver), which releases "What’s new" shows, and the inline Markdown of
// the changelog's lines, as runs of text (never HTML).
import { describe, it, expect } from 'vitest';
import { isVersion, compareVersions, releasesToShow, inlineMarkdown } from '../../utils/releases.js';

describe('isVersion', () => {
  it('takes numbers separated by dots, with a pre-release after a "-"', () => {
    for (const version of ['6.25.0', '6.25', '6', '1.0.0.3', '7.0.0-beta.2', '7.0.0-rc-1', '10.200.3000']) expect(isVersion(version), version).toBe(true);
  });
  it('refuses anything else', () => {
    for (const value of ['', 'v6.25.0', '6.25.', '.6', '6..2', '6.x', '6.25.0-', '6.25.0-beta..1', '6.25.0+build', ' 6.25.0', '6.25.0\n', '1234567890.0', '1'.repeat(65), 6.25, null, undefined, ['6.25.0'], {}]) {
      expect(isVersion(value), String(value)).toBe(false);
    }
  });
});

describe('compareVersions', () => {
  it('orders by each number in turn, as numbers (6.10 after 6.9)', () => {
    expect(compareVersions('6.25.0', '6.24.1')).toBe(1);
    expect(compareVersions('6.24.1', '6.25.0')).toBe(-1);
    expect(compareVersions('6.10.0', '6.9.9')).toBe(1);
    expect(compareVersions('10.0.0', '9.99.99')).toBe(1);
    expect(compareVersions('6.24.1', '6.24.1')).toBe(0);
  });
  it('counts a missing part as 0, and leading zeros as nothing', () => {
    expect(compareVersions('6.25', '6.25.0')).toBe(0);
    expect(compareVersions('6.25.0.1', '6.25')).toBe(1);
    expect(compareVersions('6.025.0', '6.25.0')).toBe(0);
  });
  it('puts a pre-release before its release, and orders pre-releases as semver does', () => {
    const ordered = ['1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-alpha.beta', '1.0.0-beta', '1.0.0-beta.2', '1.0.0-beta.11', '1.0.0-rc.1', '1.0.0', '1.0.1-alpha', '1.0.1'];
    for (let i = 0; i < ordered.length; i++) {
      for (let j = 0; j < ordered.length; j++) expect(compareVersions(ordered[i], ordered[j]), `${ordered[i]} vs ${ordered[j]}`).toBe(Math.sign(i - j));
    }
    expect(compareVersions('1.0.0-99999999999999999999', '1.0.0-100000000000000000000')).toBe(-1); // (numbers of any length)
  });
  it('puts what isn’t a version before every version', () => {
    expect(compareVersions('', '0.0.1')).toBe(-1);
    expect(compareVersions('6.25.0', undefined)).toBe(1);
    expect(compareVersions('nonsense', null)).toBe(0);
  });
  it('sorts a list newest first', () => {
    expect(['6.9.0', '6.24.1', '6.10.2', '7.0.0-beta.1', '6.24.0'].sort((first, second) => compareVersions(second, first))).toEqual(['7.0.0-beta.1', '6.24.1', '6.24.0', '6.10.2', '6.9.0']);
  });
});

describe('releasesToShow', () => {
  const release = (version) => ({ version, date: '2026-11-28', sections: [] });
  const RELEASES = ['7.1.0', '7.0.0', '6.9.0', '6.8.2', '6.8.1', '6.8.0', '6.7.0', '6.6.0', '6.5.0'].map(release);
  const versions = (shown) => shown.releases.map((x) => x.version);

  it('after an update: the versions after the one seen, up to the one running, newest first', () => {
    const shown = releasesToShow(RELEASES, { current: '7.0.0', since: '6.8.1', max: 6 });
    expect(versions(shown)).toEqual(['7.0.0', '6.9.0', '6.8.2']); // (7.1.0 isn't installed: not about this version)
    expect(shown.more).toBe(0);
  });
  it('at most `max`, and how many more there were', () => {
    const shown = releasesToShow(RELEASES, { current: '7.1.0', since: '6.5.0', max: 6 });
    expect(versions(shown)).toEqual(['7.1.0', '7.0.0', '6.9.0', '6.8.2', '6.8.1', '6.8.0']);
    expect(shown.more).toBe(2);
  });
  it('none when nothing is newer than the version seen', () => {
    expect(releasesToShow(RELEASES, { current: '7.1.0', since: '7.1.0', max: 6 })).toEqual({ releases: [], more: 0 });
    expect(releasesToShow(RELEASES, { current: '7.2.0', since: '7.1.0', max: 6 })).toEqual({ releases: [], more: 0 }); // (7.2.0 has no notes)
  });
  it('without a version seen (opened by hand): the latest up to the one running, and no "more"', () => {
    const shown = releasesToShow(RELEASES, { current: '7.0.0', max: 3 });
    expect(versions(shown)).toEqual(['7.0.0', '6.9.0', '6.8.2']);
    expect(shown.more).toBe(0);
  });
  it('orders them itself, and leaves the list it was given as it was', () => {
    const mixed = ['6.8.0', '7.0.0', '6.9.0'].map(release);
    expect(versions(releasesToShow(mixed, { current: '7.0.0', max: 6 }))).toEqual(['7.0.0', '6.9.0', '6.8.0']);
    expect(mixed.map((x) => x.version)).toEqual(['6.8.0', '7.0.0', '6.9.0']);
  });
});

describe('inlineMarkdown', () => {
  it('plain text is one run', () => {
    expect(inlineMarkdown('Snappier with many tabs.')).toEqual([{ text: 'Snappier with many tabs.' }]);
    expect(inlineMarkdown('')).toEqual([]);
  });
  it('`code`, with any number of backticks, and one space either side trimmed', () => {
    expect(inlineMarkdown('Run `npm run i18n` first')).toEqual([{ text: 'Run ' }, { text: 'npm run i18n', code: true }, { text: ' first' }]);
    expect(inlineMarkdown('``a `tick` inside``')).toEqual([{ text: 'a `tick` inside', code: true }]);
    expect(inlineMarkdown('`` `x` ``')).toEqual([{ text: '`x`', code: true }]);
    expect(inlineMarkdown('`<b>` and `**not bold**`')).toEqual([{ text: '<b>', code: true }, { text: ' and ' }, { text: '**not bold**', code: true }]);
  });
  it('**strong**, with code inside it', () => {
    expect(inlineMarkdown('Settings → **Lite mode**: icons')).toEqual([{ text: 'Settings → ' }, { text: 'Lite mode', strong: true }, { text: ': icons' }]);
    expect(inlineMarkdown('**Press `Alt+Q`** now')).toEqual([{ text: 'Press ', strong: true }, { text: 'Alt+Q', code: true, strong: true }, { text: ' now' }]);
  });
  it('links and autolinks: their text only', () => {
    expect(inlineMarkdown('See [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) here')).toEqual([{ text: 'See Keep a Changelog here' }]);
    expect(inlineMarkdown('[the `docs`](https://x.com/a_(b)) and <https://example.com/x>')).toEqual([{ text: 'the ' }, { text: 'docs', code: true }, { text: ' and https://example.com/x' }]);
    expect(inlineMarkdown('[a](https://x.com "Title")')).toEqual([{ text: 'a' }]);
  });
  it('markers that don’t close, or aren’t markers, stay as typed', () => {
    for (const text of ['2 * 3 ** 4', 'a ** b **', '`open', '[not a link]', '[text] (url)', '[a](b c)', '[](x)', '<kbd>', 'a < b > c', 'my_repo_name', 'Alt+Shift+* key', '**', '****']) {
      expect(inlineMarkdown(text), text).toEqual([{ text }]);
    }
  });
  it('a backslash escapes a punctuation mark, and is kept before anything else', () => {
    expect(inlineMarkdown('\\*\\*not bold\\*\\* \\`x\\` C:\\Users')).toEqual([{ text: '**not bold** `x` C:\\Users' }]);
  });
  it('HTML is text, never markup', () => {
    expect(inlineMarkdown('<img src=x onerror=alert(1)> **<script>**')).toEqual([{ text: '<img src=x onerror=alert(1)> ' }, { text: '<script>', strong: true }]);
  });
});
