// Release notes, for "What’s new" (switcher.js showWhatsNew): which version is newer than which, which releases to
// show, and the little Markdown their lines are written in. Pure: the worker uses it too (what was seen before an
// update). The notes themselves are utils/changelog.js, which `npm run changelog` (scripts/changelog.js) writes from
// CHANGELOG.md.

// Numbers separated by dots (as many as Chrome's four, or more), and a semver pre-release after a "-" (7.0.0-beta.2).
const VERSION_PATTERN = /^\d{1,9}(\.\d{1,9})*(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$/;
/** Whether `value` is a version: "6.25.0", "6.25", "1.0.0.3", "7.0.0-beta.2". */
export const isVersion = (value) => typeof value === 'string' && value.length <= 64 && VERSION_PATTERN.test(value);

// Two runs of digits as numbers, however long (a pre-release's number may be): by length, then digit by digit.
function compareDigits(first, second) {
  const firstDigits = first.replace(/^0+(?=\d)/, ''), secondDigits = second.replace(/^0+(?=\d)/, '');
  return firstDigits.length - secondDigits.length || (firstDigits < secondDigits ? -1 : firstDigits > secondDigits ? 1 : 0);
}
// One pre-release identifier with another (semver 11.4): numbers by value and before words; words by their characters.
function compareIdentifiers(first, second) {
  const firstIsNumber = /^\d+$/.test(first), secondIsNumber = /^\d+$/.test(second);
  if (firstIsNumber && secondIsNumber) return compareDigits(first, second);
  if (firstIsNumber !== secondIsNumber) return firstIsNumber ? -1 : 1;
  return first < second ? -1 : first > second ? 1 : 0;
}

/**
 * Which of two versions is the newer, as semver orders them: -1 when `first` is older than `second`, 0 when they are
 * the same, 1 when it is newer. A missing part counts as 0 (6.25 is 6.25.0); a pre-release comes before its release
 * (7.0.0-beta.2 < 7.0.0). Something that isn't a version comes before every version.
 */
export function compareVersions(first, second) {
  const firstValid = isVersion(first), secondValid = isVersion(second);
  if (!firstValid || !secondValid) return firstValid === secondValid ? 0 : firstValid ? 1 : -1;
  const split = (version) => { const dash = version.indexOf('-'); return dash < 0 ? [version.split('.'), null] : [version.slice(0, dash).split('.'), version.slice(dash + 1).split('.')]; };
  const [firstNumbers, firstPre] = split(first), [secondNumbers, secondPre] = split(second);
  for (let i = 0; i < Math.max(firstNumbers.length, secondNumbers.length); i++) {
    const order = compareDigits(firstNumbers[i] || '0', secondNumbers[i] || '0');
    if (order) return Math.sign(order);
  }
  if (!firstPre || !secondPre) return firstPre === secondPre ? 0 : firstPre ? -1 : 1;
  for (let i = 0; i < Math.min(firstPre.length, secondPre.length); i++) {
    const order = compareIdentifiers(firstPre[i], secondPre[i]);
    if (order) return Math.sign(order);
  }
  return Math.sign(firstPre.length - secondPre.length);
}

/**
 * The releases "What’s new" shows ([{ version, date, sections }], as in utils/changelog.js), newest first: those after
 * `since` (the version whose notes were shown last) up to `current` (the one running; a newer one's notes would be
 * about something not installed), at most `max`. Without `since`: the latest ones up to `current`.
 * `more`: how many newer than `since` didn't fit (0 without `since`).
 */
export function releasesToShow(releases, { current, since = '', max }) {
  const newest = releases
    .filter((release) => compareVersions(release.version, current) <= 0 && (!since || compareVersions(release.version, since) > 0))
    .sort((first, second) => compareVersions(second.version, first.version));
  return { releases: newest.slice(0, max), more: since ? Math.max(0, newest.length - max) : 0 };
}

// Where the link that starts at `start` ("[text](address)") ends, past its ")", and its text; null when it isn't one.
function linkAt(text, start) {
  let i = start + 1;
  for (; i < text.length && text[i] !== ']'; i++) if (text[i] === '\\') i++;
  if (i >= text.length || i === start + 1 || text[i + 1] !== '(') return null;
  const label = text.slice(start + 1, i);
  let depth = 0;
  for (let j = i + 2; j < text.length; j++) {
    if (text[j] === '\\') { j++; continue; }
    if (/\s/.test(text[j]) && depth === 0 && !/^\s+("[^"]*"|'[^']*')?\s*\)/.test(text.slice(j))) return null; // (an address has no spaces, but a title may follow it)
    if (text[j] === '(') depth++;
    else if (text[j] === ')' && depth-- === 0) return { label, end: j + 1 };
  }
  return null;
}

/**
 * A changelog line's inline Markdown, as runs of text to draw as text (never as HTML): [{ text, code?, strong? }].
 * `code` (any number of backticks), **strong**, [a link](address) and <https://an.address> (shown as their text), and
 * backslash escapes. Anything else is plain text, a marker that isn't closed included.
 */
export function inlineMarkdown(text, style = {}) {
  const runs = [];
  const push = (run) => {
    const last = runs[runs.length - 1];
    if (last && !last.code && !run.code && !!last.strong === !!run.strong) last.text += run.text; // (plain text in a row: one run)
    else runs.push(run);
  };
  const add = (value, extra = {}) => { if (value) push({ text: value, ...style, ...extra }); };
  let i = 0;
  while (i < text.length) {
    const character = text[i];
    if (character === '\\' && /[!-/:-@[-`{-~]/.test(text[i + 1] || '')) { add(text[i + 1]); i += 2; continue; } // an escaped punctuation mark
    if (character === '`') {
      const fence = /^`+/.exec(text.slice(i))[0];
      const closing = new RegExp(`(?<!\`)${fence}(?!\`)`, 'g'); // (as many backticks, no more)
      closing.lastIndex = i + fence.length;
      const found = closing.exec(text);
      if (!found) { add(fence); i += fence.length; continue; }
      let code = text.slice(i + fence.length, found.index);
      if (/^ [^]*[^ ][^]* $/.test(code)) code = code.slice(1, -1); // (`` `x` `` is written with spaces inside)
      add(code, { code: true });
      i = found.index + fence.length;
      continue;
    }
    if (character === '*' && text[i + 1] === '*' && text[i + 2] && !/\s/.test(text[i + 2])) {
      let end = text.indexOf('**', i + 3);
      while (end > 0 && /\s/.test(text[end - 1])) end = text.indexOf('**', end + 1); // (it closes after text, not after a space)
      if (end > 0) { inlineMarkdown(text.slice(i + 2, end), { ...style, strong: true }).forEach(push); i = end + 2; continue; }
    }
    if (character === '[') {
      const link = linkAt(text, i);
      if (link) { inlineMarkdown(link.label, style).forEach(push); i = link.end; continue; }
    }
    if (character === '<') {
      const autolink = /^<([a-z][a-z0-9+.-]{1,31}:[^\s<>]*)>/i.exec(text.slice(i));
      if (autolink) { add(autolink[1]); i += autolink[0].length; continue; }
    }
    add(character);
    i++;
  }
  return runs;
}

// ---- CHANGELOG.md itself (Keep a Changelog 1.1.0): scripts/changelog.js writes utils/changelog.js with it, and the
// updater (utils/update-check.js) reads the notes of a version not installed yet from GitHub's copy.
/** Keep a Changelog's kinds of change, in the order a release lists them. */
export const KINDS = Object.freeze(['added', 'changed', 'deprecated', 'removed', 'fixed', 'security']);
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
