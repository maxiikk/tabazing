// Text snippets (utils/snippets.js): placeholders filled in (dates, fill-ins, the cursor), abbreviations matched and
// clashing, what is kept and what the pages are told, imports, exports and a backup's snippets added.
import { describe, it, expect } from 'vitest';
import {
  expandSnippet, fillSnippet, formatDate, matchAbbreviation, abbreviationConflicts, snippetScore, topSnippets, getSnippets, updateSnippets,
  syncSnippetKeys, recordSnippetUse, mergeSnippets, parseSnippetFile, exportSnippets, cleanSite, isSiteOff, hasPlaceholders, SNIPPET_LIMITS,
} from '../../utils/snippets.js';
import { KEY } from '../../utils/constants.js';

const NOW = new Date(2025, 0, 31, 14, 5, 9).getTime(); // Friday 31 January 2025, 14:05:09 (local time)
const filled = (body, context = {}, fill = {}) => fillSnippet(expandSnippet(body, { now: NOW, locale: 'en-US', ...context }), fill);
const snippet = (id, more = {}) => ({ id, name: id, abbreviation: '', body: 'text of ' + id, folder: '', uses: 0, used: 0, t: 1, ...more });

describe('placeholders', () => {
  it('fills in dates and times, in a format of their own', () => {
    expect(filled('{date:YYYY-MM-DD}').text).toBe('2025-01-31');
    expect(filled('{date:dddd, D MMMM YY}').text).toBe('Friday, 31 January 25');
    expect(filled('{date:ddd D MMM}').text).toBe('Fri 31 Jan');
    expect(filled('{time:HH:mm:ss}').text).toBe('14:05:09');
    expect(filled('{time:h:mm A}').text).toBe('2:05 PM');
    expect(filled('{date:[Week of] M/D}').text).toBe('Week of 1/31');
    expect(filled('{date}').text).toBe('1/31/2025');
    expect(filled('{time}').text).toBe('02:05 PM');
  });
  it('shifts dates: days, weeks, months (to the month’s last day at most), years, hours and minutes', () => {
    expect(filled('{date+7d:YYYY-MM-DD}').text).toBe('2025-02-07');
    expect(filled('{date-1w:YYYY-MM-DD}').text).toBe('2025-01-24');
    expect(filled('{date+1m:YYYY-MM-DD}').text).toBe('2025-02-28');
    expect(filled('{date+1y-1d:YYYY-MM-DD}').text).toBe('2026-01-30');
    expect(filled('{time+2h:HH:mm}').text).toBe('16:05');
    expect(filled('{time-10min:HH:mm}').text).toBe('13:55');
  });
  it('fills in the page’s address, title and site', () => {
    expect(filled('{title} – {url} ({site})', { url: 'https://www.example.com/a?b', title: 'Example' }).text).toBe('Example – https://www.example.com/a?b (example.com)');
  });
  it('leaves the clipboard, the selection and the cursor for the page, and asks for each fill-in once', () => {
    const expanded = expandSnippet('Hi {input:Name}, {choice:Size=S|M|L} {input:Name}{cursor} {clipboard}{selection}', { now: NOW });
    expect(expanded.fields).toEqual([{ kind: 'input', name: 'Name', value: '' }, { kind: 'choice', name: 'Size', options: ['S', 'M', 'L'] }]);
    expect(expanded.parts).toEqual(['Hi ', { kind: 'field', index: 0 }, ', ', { kind: 'field', index: 1 }, ' ', { kind: 'field', index: 0 }, { kind: 'cursor' }, ' ', { kind: 'clipboard' }, { kind: 'selection' }]);
    expect(fillSnippet(expanded, { values: ['Ann', 'M'], clipboard: 'copied', selection: '!' })).toEqual({ text: 'Hi Ann, M Ann copied!', cursor: 13 });
  });
  it('fills a fill-in left out with its default, a choice with its first option', () => {
    expect(filled('{input:City=Athens} {choice:Yes|No}').text).toBe('Athens Yes');
  });
  it('puts the caret at the first {cursor}, or after it all (-1)', () => {
    expect(filled('a{cursor}b{cursor}c')).toEqual({ text: 'abc', cursor: 1 });
    expect(filled('abc')).toEqual({ text: 'abc', cursor: -1 });
  });
  it('leaves anything else in braces as it is, and makes "{{" a brace', () => {
    expect(filled('{"a": {"b": 1}} {unknown} {choice:} {{date}').text).toBe('{"a": {"b": 1}} {unknown} {choice:} {date}');
  });
  it('hasPlaceholders: whether the text has one', () => {
    expect(hasPlaceholders('Hello {input:Name}')).toBe(true);
    expect(hasPlaceholders('{"json": 1}')).toBe(false);
  });
  it('formatDate: words in the language asked for', () => {
    expect(formatDate(new Date(NOW), 'dddd D MMMM', 'de')).toBe('Freitag 31 Januar');
  });
});

describe('abbreviations', () => {
  it('matches the longest abbreviation the text before the caret ends with', () => {
    expect(matchAbbreviation('my address: ;addr', [';a', ';addr', ';ad'])).toBe(';addr');
    expect(matchAbbreviation('nothing here', [';a'])).toBe('');
  });
  it('takes one that begins with a letter or digit only as a word of its own', () => {
    expect(matchAbbreviation('my sig', ['sig'])).toBe('sig');
    expect(matchAbbreviation('sig', ['sig'])).toBe('sig');
    expect(matchAbbreviation('design', ['sig'])).toBe('');
    expect(matchAbbreviation('word;sig', [';sig'])).toBe(';sig');
  });
  it('finds the clashes: the same abbreviation, and (expanding at once) one that begins another', () => {
    const list = [snippet('a', { abbreviation: ';addr' }), snippet('b', { abbreviation: ';a' }), snippet('c', { abbreviation: ';sig' })];
    expect(abbreviationConflicts(';addr', list, { id: 'x' }).map(({ snippet: other, kind }) => [other.id, kind])).toEqual([['a', 'same'], ['b', 'prefix']]);
    expect(abbreviationConflicts(';addr', list, { id: 'a', trigger: 'delimiter' })).toEqual([]);
    expect(abbreviationConflicts('', list)).toEqual([]);
  });
});

describe('choosing snippets', () => {
  it('lists the most used first, then the most recently used, then by name, those with text only', () => {
    const list = [snippet('b'), snippet('a'), snippet('c', { uses: 3 }), snippet('d', { uses: 1, used: 5 }), snippet('e', { uses: 1, used: 9 }), snippet('f', { body: '' })];
    expect(topSnippets(list, 4).map((item) => item.id)).toEqual(['c', 'e', 'd', 'a']);
  });
  it('scores a fuzzy search: the abbreviation, then the name’s start, the name, letters in order, the text', () => {
    const item = snippet('x', { name: 'Home address', abbreviation: ';addr', body: 'Main street 1' });
    expect(snippetScore(item, ';addr')).toBeGreaterThan(snippetScore(item, 'home'));
    expect(snippetScore(item, 'home')).toBeGreaterThan(snippetScore(item, 'address'));
    expect(snippetScore(item, 'address')).toBeGreaterThan(snippetScore(item, 'hmadr'));
    expect(snippetScore(item, 'hmadr')).toBeGreaterThan(snippetScore(item, 'street'));
    expect(snippetScore(item, 'street')).toBeGreaterThan(0);
    expect(snippetScore(item, 'zebra')).toBe(0);
  });
});

describe('what is kept', () => {
  it('is cleaned on every read, with the settings’ defaults', async () => {
    await chrome.storage.local.set({ [KEY.SNIPPETS]: { list: [snippet('ok', { abbreviation: ' ;o k ', uses: -2 }), { id: 'Bad ID', body: 'x' }, null, snippet('ok')], settings: { trigger: 'later', sitesOff: ['https://www.Mail.example.com/inbox', 'not a site'] } } });
    const data = await getSnippets();
    expect(data.list).toEqual([snippet('ok', { abbreviation: ';ok' })]);
    expect(data.settings).toEqual({ expand: true, trigger: 'instant', sitesOff: ['mail.example.com'] });
    expect(data.seeded).toBe(false);
  });
  it('writes what the pages need with the snippets, only when it changed, and none while expanding is off', async () => {
    await updateSnippets((data) => { data.list.push(snippet('a', { abbreviation: ';a' }), snippet('b', { abbreviation: ';a' }), snippet('c')); });
    expect((await chrome.storage.local.get(KEY.SNIPPET_KEYS))[KEY.SNIPPET_KEYS]).toEqual({ abbreviations: [';a'], trigger: 'instant', sitesOff: [] });
    const writes = chrome.storage.local.set.mock.calls.length;
    await recordSnippetUse('a', 77);
    expect(chrome.storage.local.set.mock.calls.length).toBe(writes + 1);
    expect(chrome.storage.local.set.mock.calls.at(-1)[0]).not.toHaveProperty(KEY.SNIPPET_KEYS);
    expect((await getSnippets()).list[0]).toMatchObject({ uses: 1, used: 77 });
    await updateSnippets((data) => { data.settings.expand = false; });
    expect((await chrome.storage.local.get(KEY.SNIPPET_KEYS))[KEY.SNIPPET_KEYS].abbreviations).toEqual([]);
  });
  it('syncSnippetKeys: writes them again when they don’t match the snippets (a restore)', async () => {
    await chrome.storage.local.set({ [KEY.SNIPPETS]: { list: [snippet('a', { abbreviation: 'xy' })] } });
    expect(await syncSnippetKeys()).toEqual({ abbreviations: ['xy'], trigger: 'instant', sitesOff: [] });
    expect((await chrome.storage.local.get(KEY.SNIPPET_KEYS))[KEY.SNIPPET_KEYS].abbreviations).toEqual(['xy']);
  });
  it('sites: kept as their host, off there and on the sites under them', () => {
    expect(cleanSite('HTTPS://www.Example.com:8080/x')).toBe('example.com:8080');
    expect(cleanSite('a b')).toBe('');
    expect(isSiteOff('mail.example.com', ['example.com'])).toBe(true);
    expect(isSiteOff('www.example.com', ['example.com'])).toBe(true);
    expect(isSiteOff('notexample.com', ['example.com'])).toBe(false);
  });
});

describe('import, export, restore', () => {
  it('exports name, abbreviation, text and folder, and reads them back', () => {
    const file = exportSnippets([snippet('a', { name: 'A', abbreviation: ';a', folder: 'Work', uses: 4 })]);
    expect(JSON.parse(file)).toEqual({ app: 'Windowful tabs', kind: 'snippets', version: 1, snippets: [{ name: 'A', abbreviation: ';a', body: 'text of a', folder: 'Work' }] });
    expect(parseSnippetFile(file)).toEqual([{ name: 'A', abbreviation: ';a', body: 'text of a', folder: 'Work' }]);
  });
  it('reads another expander’s list of { label, shortcut, text }, and nothing from a file that isn’t one', () => {
    expect(parseSnippetFile(JSON.stringify([{ label: 'Sig', shortcut: '-sig', text: 'Bye', tag: 'Mail' }, { label: 'empty' }, 5]))).toEqual([{ name: 'Sig', abbreviation: '-sig', body: 'Bye', folder: 'Mail' }]);
    expect(parseSnippetFile('not json')).toBe(null);
    expect(parseSnippetFile('{"a": 1}')).toBe(null);
  });
  it('adds those not here yet (by name and text), naming one without a name after its text', async () => {
    await updateSnippets((data) => { data.list.push(snippet('a', { name: 'A', body: 'one' })); });
    expect(await mergeSnippets([{ name: 'A', body: 'one' }, { name: 'B', body: 'two', abbreviation: ';b' }, { body: 'three  words here' }, { name: 'C' }, null])).toEqual({ added: 2, skipped: 3 });
    const { list } = await getSnippets();
    expect(list.map((item) => [item.name, item.body, item.abbreviation])).toEqual([['A', 'one', ''], ['B', 'two', ';b'], ['three words here', 'three  words here', '']]);
    expect(new Set(list.map((item) => item.id)).size).toBe(3);
  });
  it('adds no more than the most kept', async () => {
    await updateSnippets((data) => { for (let i = 0; i < SNIPPET_LIMITS.MAX - 1; i++) data.list.push(snippet('s' + i)); });
    expect(await mergeSnippets([{ name: 'x', body: 'x' }, { name: 'y', body: 'y' }])).toEqual({ added: 1, skipped: 1 });
  });
});
