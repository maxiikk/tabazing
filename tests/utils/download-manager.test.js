import { describe, it, expect } from 'vitest';
import {
  fileNameOf, extensionOf, downloadName, typeOf, hostOf, siteOf, stateOf, reasonOf, describeDownload, fractionOf, filterDownloads, sortDownloads,
  groupDownloads, dateGroupOf, createSpeedTracker, secondsLeft, summarize, cleanRules, ruleMatches, routeDownload, fillPattern, sanitizePath,
  fileUrlOf, opensInBrowser, drawProgressRing, downloadPreferences, DOWNLOAD_SETTINGS, folderFor, placeDownload,
} from '../../utils/download-manager.js';

const NOW = new Date(2025, 5, 18, 15, 0, 0).getTime(); // a Wednesday, 15:00 local time
const at = (daysAgo, hour = 12) => { const date = new Date(NOW); date.setDate(date.getDate() - daysAgo); date.setHours(hour, 0, 0, 0); return date.toISOString(); };
let nextId = 1;
const item = (fields = {}) => ({
  id: nextId++, url: 'https://files.example.com/a.zip', finalUrl: '', referrer: '', filename: 'C:\\Users\\me\\Downloads\\a.zip', mime: '', state: 'complete', paused: false,
  danger: 'safe', exists: true, bytesReceived: 100, totalBytes: 100, fileSize: 100, startTime: at(0), endTime: at(0), error: undefined, canResume: false, ...fields,
});
const record = (fields) => describeDownload(item(fields));

describe('what a download is', () => {
  it('names the file from its path, whichever slashes, else from its address', () => {
    expect(fileNameOf('C:\\a\\b c.pdf')).toBe('b c.pdf');
    expect(fileNameOf('/home/me/x.tar.gz')).toBe('x.tar.gz');
    expect(extensionOf('x.tar.GZ')).toBe('gz');
    expect(extensionOf('README')).toBe('');
    expect(downloadName({ filename: '', url: 'https://x.org/files/My%20Song.mp3?x=1' })).toBe('My Song.mp3');
    expect(downloadName({ filename: '', url: 'data:text/plain,hi' })).toBe('data:text/plain,hi');
  });

  it('tells the type by the extension, else by the MIME type', () => {
    expect(typeOf({ filename: 'a.MKV' })).toBe('video');
    expect(typeOf({ filename: 'a.flac' })).toBe('audio');
    expect(typeOf({ filename: 'a.webp' })).toBe('image');
    expect(typeOf({ filename: 'a.docx' })).toBe('document');
    expect(typeOf({ filename: 'a.7z' })).toBe('archive');
    expect(typeOf({ filename: 'setup.exe' })).toBe('program');
    expect(typeOf({ filename: 'blob', mime: 'image/png' })).toBe('image');
    expect(typeOf({ filename: '', url: 'https://x.org/get?id=1', mime: 'application/pdf' })).toBe('document');
    expect(typeOf({ filename: 'thing.xyz', mime: 'application/octet-stream' })).toBe('other');
  });

  it('finds the site: the address, else the page that asked, else the media job', () => {
    expect(hostOf('https://www.Example.com/a')).toBe('example.com');
    expect(hostOf('blob:https://example.com/123')).toBe('');
    expect(siteOf({ url: 'blob:https://x.com/1', referrer: 'https://www.pics.org/page' })).toBe('pics.org');
    expect(siteOf({ url: 'blob:https://x.com/1', source: 'https://cdn.videos.net/v.mp4' })).toBe('cdn.videos.net');
    expect(siteOf({ url: 'data:,x' })).toBe('');
  });

  it('says its state, and why it failed in a few kinds', () => {
    expect(stateOf(item({ state: 'in_progress' }))).toBe('running');
    expect(stateOf(item({ state: 'in_progress', paused: true }))).toBe('paused');
    expect(stateOf(item({ state: 'in_progress', danger: 'uncommon' }))).toBe('dangerous');
    expect(stateOf(item({ state: 'complete', exists: false }))).toBe('missing');
    expect(stateOf(item({ state: 'interrupted', error: 'USER_CANCELED' }))).toBe('cancelled');
    expect(stateOf(item({ state: 'interrupted', error: 'NETWORK_FAILED' }))).toBe('failed');
    expect(reasonOf({ error: 'FILE_NO_SPACE' })).toBe('space');
    expect(reasonOf({ error: 'SERVER_FORBIDDEN' })).toBe('denied');
    expect(reasonOf({ error: 'FILE_HASH_MISMATCH' })).toBe('file');
    expect(reasonOf({ error: 'SOMETHING_NEW' })).toBe('other');
  });

  it('describes it: its size once done, how far it is while running', () => {
    const running = record({ state: 'in_progress', bytesReceived: 25, totalBytes: 100, fileSize: 0 });
    expect(running).toMatchObject({ state: 'running', received: 25, total: 100, size: 100, type: 'archive', site: 'files.example.com', name: 'a.zip' });
    expect(fractionOf(running)).toBe(0.25);
    expect(fractionOf(record({ state: 'in_progress', totalBytes: 0 }))).toBe(-1);
    expect(fractionOf(record({}))).toBe(1);
    expect(describeDownload(item({ url: 'blob:x' }), { url: 'https://media.site/v.mp4' }).site).toBe('media.site');
  });
});

describe('finding, sorting and grouping', () => {
  const records = [
    record({ id: 1, filename: 'b.mp4', startTime: at(0, 9), state: 'in_progress', bytesReceived: 10, totalBytes: 50 }),
    record({ id: 2, filename: 'a.pdf', url: 'https://docs.org/a.pdf', startTime: at(1), fileSize: 300 }),
    record({ id: 3, filename: 'c.png', url: 'https://pics.net/c.png', startTime: at(4), fileSize: 20 }),
    record({ id: 4, filename: 'd.zip', startTime: at(20), state: 'interrupted', error: 'NETWORK_FAILED', fileSize: 0, totalBytes: 0 }),
    record({ id: 5, filename: 'e.mp3', url: 'data:audio/mp3,x', startTime: at(60), fileSize: 5 }),
  ];
  const ids = (list) => list.map((entry) => entry.id);

  it('filters by words, state, type, site and dates', () => {
    expect(ids(filterDownloads(records, { query: 'DOCS a.pdf' }, NOW))).toEqual([2]);
    expect(ids(filterDownloads(records, { query: 'pics.net' }, NOW))).toEqual([3]);
    expect(ids(filterDownloads(records, { state: 'active' }, NOW))).toEqual([1]);
    expect(ids(filterDownloads(records, { state: 'failed' }, NOW))).toEqual([4]);
    expect(ids(filterDownloads(records, { type: 'image' }, NOW))).toEqual([3]);
    expect(ids(filterDownloads(records, { site: 'docs.org' }, NOW))).toEqual([2]);
    expect(ids(filterDownloads(records, { range: 'today' }, NOW))).toEqual([1]);
    expect(ids(filterDownloads(records, { range: 'week' }, NOW))).toEqual([1, 2, 3]);
    expect(ids(filterDownloads(records, { range: 'month' }, NOW))).toEqual([1, 2, 3, 4]);
    expect(ids(filterDownloads(records, { range: 'custom', from: Date.parse(at(4)), to: Date.parse(at(1)) }, NOW))).toEqual([2, 3]);
    expect(ids(filterDownloads(records, { range: 'custom', from: 0, to: Date.parse(at(20)) }, NOW))).toEqual([4, 5]);
  });

  it('sorts by each order, either way, no site last', () => {
    expect(ids(sortDownloads(records, 'date'))).toEqual([1, 2, 3, 4, 5]);
    expect(ids(sortDownloads(records, 'date', 'ascending'))).toEqual([5, 4, 3, 2, 1]);
    expect(ids(sortDownloads(records, 'name', 'ascending'))).toEqual([2, 1, 3, 4, 5]);
    expect(ids(sortDownloads(records, 'size'))).toEqual([2, 1, 3, 5, 4]);
    expect(ids(sortDownloads(records, 'type', 'ascending'))).toEqual([1, 5, 3, 2, 4]);
    expect(ids(sortDownloads(records, 'site', 'ascending')).at(-1)).toBe(5);
    expect(ids(sortDownloads(records, 'site', 'descending')).at(-1)).toBe(5);
  });

  it('groups by date (today, yesterday, the last week, month, then by month), type and site', () => {
    expect(dateGroupOf(Date.parse(at(0, 0)), NOW)).toBe('today');
    expect(dateGroupOf(Date.parse(at(1, 23)), NOW)).toBe('yesterday');
    expect(dateGroupOf(Date.parse(at(6)), NOW)).toBe('week');
    expect(dateGroupOf(Date.parse(at(29)), NOW)).toBe('month');
    expect(dateGroupOf(new Date(2025, 2, 3).getTime(), NOW)).toBe('2025-03');
    const sorted = sortDownloads(records, 'date');
    const byDate = groupDownloads(sorted, 'date', { now: NOW });
    expect(byDate.map((group) => group.value)).toEqual(['today', 'yesterday', 'week', 'month', '2025-04']);
    expect(groupDownloads(sortDownloads(records, 'date', 'ascending'), 'date', { now: NOW, sort: 'date', direction: 'ascending' })[0].value).toBe('2025-04');
    expect(groupDownloads(sorted, 'type', { now: NOW }).map((group) => group.value)).toEqual(['video', 'audio', 'image', 'document', 'archive']);
    const bySite = groupDownloads(sorted, 'site', { now: NOW });
    expect(bySite.map((group) => group.value)).toEqual(['docs.org', 'files.example.com', 'pics.net', '']);
    expect(ids(bySite[1].records)).toEqual([1, 4]); // (in their order)
    expect(groupDownloads(sorted, 'none')).toEqual([{ key: 'all', by: 'none', value: '', records: sorted }]);
  });
});

describe('speed, time left and the totals', () => {
  it('smooths the speed so it doesn’t jump, and starts again after a restart', () => {
    const tracker = createSpeedTracker({ halfLife: 1000 });
    expect(tracker.sample(1, 0, 0)).toBe(0);
    expect(tracker.sample(1, 1000, 1000)).toBe(1000);
    const next = tracker.sample(1, 4000, 2000); // 3000/s now: halfway there after one half-life
    expect(next).toBe(2000);
    expect(tracker.speed(1)).toBe(2000);
    expect(tracker.sample(1, 10, 3000)).toBe(0); // (fewer bytes: it began again)
    tracker.forget(1);
    expect(tracker.speed(1)).toBe(0);
  });

  it('says the seconds left only while it runs with a known size', () => {
    expect(secondsLeft(record({ state: 'in_progress', bytesReceived: 100, totalBytes: 1100 }), 100)).toBe(10);
    expect(secondsLeft(record({ state: 'in_progress', paused: true, bytesReceived: 100, totalBytes: 1100 }), 100)).toBe(null);
    expect(secondsLeft(record({ state: 'in_progress', totalBytes: 0 }), 100)).toBe(null);
  });

  it('sums the running ones, today’s and what is on the disk', () => {
    const records = [
      record({ id: 1, state: 'in_progress', bytesReceived: 30, totalBytes: 100 }),
      record({ id: 2, state: 'in_progress', paused: true, bytesReceived: 10, totalBytes: 100 }),
      record({ id: 3, fileSize: 500 }),
      record({ id: 4, fileSize: 700, startTime: at(3) }),
      record({ id: 5, exists: false, fileSize: 900 }),
    ];
    expect(summarize(records, { now: NOW, speedOf: (id) => (id === 1 ? 2048 : 999) })).toEqual({
      active: 2, running: 1, speed: 2048, received: 40, total: 200, fraction: 0.2, todayCount: 4, todayBytes: 30 + 10 + 500 + 900, diskCount: 2, diskBytes: 1200,
    });
  });
});

describe('rules', () => {
  const download = { filename: 'Report Q1.PDF', url: 'https://cdn.Reports.example.com/x/Report%20Q1.PDF', finalUrl: '', referrer: '', mime: 'application/pdf' };
  const rules = cleanRules({ rules: [
    { id: 'off', enabled: false, when: 'type', value: 'document', folder: 'Never' },
    { id: 'site', when: 'site', value: 'https://www.example.com/', folder: 'Sites/{site}/{year}', rename: '{date} {name}', conflict: 'overwrite' },
    { id: 'all', when: 'url', value: '.*', folder: 'Everything' },
  ] });

  it('keeps only valid rules, with defaults', () => {
    expect(cleanRules({ rules: [{ when: 'nope', conflict: 'x', value: 5 }, null, 'x'] })).toEqual([
      { id: 'rule-0', enabled: true, when: 'type', value: '', folder: '', rename: '', conflict: 'uniquify' },
    ]);
    expect(cleanRules({ rules: [{ id: 'a' }, { id: 'a' }] }).map((rule) => rule.id)).toEqual(['a', 'a-']);
    expect(cleanRules(undefined)).toEqual([]);
  });

  it('matches by type, site (and its subdomains), name or address (regular expressions, case aside)', () => {
    const rule = (fields) => ({ id: 'r', enabled: true, folder: '', rename: '', conflict: 'uniquify', ...fields });
    expect(ruleMatches(rule({ when: 'type', value: 'document' }), download)).toBe(true);
    expect(ruleMatches(rule({ when: 'type', value: 'video' }), download)).toBe(false);
    expect(ruleMatches(rule({ when: 'site', value: 'example.com' }), download)).toBe(true);
    expect(ruleMatches(rule({ when: 'site', value: 'ample.com' }), download)).toBe(false);
    expect(ruleMatches(rule({ when: 'name', value: '^report' }), download)).toBe(true);
    expect(ruleMatches(rule({ when: 'url', value: '/x/' }), download)).toBe(true);
    expect(ruleMatches(rule({ when: 'url', value: '([' }), download)).toBe(false); // (not a valid expression)
    expect(ruleMatches(rule({ when: 'name', value: '' }), download)).toBe(false);
  });

  it('routes by the first enabled rule that matches, filling in the tokens', () => {
    const now = new Date(2025, 0, 5, 7, 8, 9);
    expect(fillPattern('{name}|{extension}|{site}|{type}|{date}|{time}|{year}{month}{day}|{other}', download, now))
      .toBe('Report Q1|pdf|cdn.reports.example.com|document|2025-01-05|07-08-09|20250105|{other}');
    expect(routeDownload(rules, download, now)).toEqual({ filename: 'Sites/cdn.reports.example.com/2025/2025-01-05 Report Q1.pdf', conflictAction: 'overwrite', rule: rules[1] });
    expect(routeDownload(rules, { ...download, url: 'https://other.org/a.bin', filename: 'a.bin' }, now)).toMatchObject({ filename: 'Everything/a.bin', conflictAction: 'uniquify' });
    expect(routeDownload(rules.slice(0, 1), download, now)).toBe(null);
    const keepsExtension = cleanRules([{ when: 'type', value: 'document', rename: '{name}-copy.{extension}' }]);
    expect(routeDownload(keepsExtension, download, now).filename).toBe('Report Q1-copy.pdf');
  });

  it('makes a path the browser takes: relative, no "..", no forbidden characters or device names', () => {
    expect(sanitizePath('/a/../b:c/ d. /CON/x?.txt')).toBe('a/b_c/d/_CON/x_.txt');
    expect(sanitizePath('..\\..\\')).toBe('');
    expect(sanitizePath('.hidden/ok')).toBe('hidden/ok');
    const evil = cleanRules([{ when: 'type', value: 'document', folder: '../../Windows', rename: '{name}/../../x' }]);
    expect(routeDownload(evil, download).filename).toBe('Windows/Report Q1_.._.._x.pdf');
  });
});

describe('the toolbar icon and files', () => {
  it('makes file: addresses of local paths', () => {
    expect(fileUrlOf('C:\\Users\\me\\a b#1.pdf')).toBe('file:///C:/Users/me/a%20b%231.pdf');
    expect(fileUrlOf('/home/me/x.png')).toBe('file:///home/me/x.png');
    expect(fileUrlOf('\\\\server\\share\\x.txt')).toBe('file://server/share/x.txt');
    expect(fileUrlOf('')).toBe('');
  });

  it('opens in a tab only what the browser shows itself, never pages, SVG or programs', () => {
    for (const name of ['a.PDF', 'b.png', 'c.mp4', 'd.mp3', 'e.txt']) expect(opensInBrowser(name), name).toBe(true);
    for (const name of ['a.html', 'b.svg', 'c.exe', 'd.zip', 'noextension']) expect(opensInBrowser(name), name).toBe(false);
  });

  it('draws the ring: the track, then the share done from the top', () => {
    const calls = [];
    const context = new Proxy({}, { get: (target, name) => (name in target ? target[name] : (...values) => calls.push([name, ...values])), set: (target, name, value) => { target[name] = value; return true; } });
    drawProgressRing(context, 32, 0.5, { color: '#f00' });
    const arcs = calls.filter(([name]) => name === 'arc');
    expect(arcs).toHaveLength(2);
    expect(arcs[1][4]).toBeCloseTo(-Math.PI / 2);
    expect(arcs[1][5]).toBeCloseTo(-Math.PI / 2 + Math.PI);
    expect(context.strokeStyle).toBe('#f00');
    calls.length = 0;
    drawProgressRing(context, 16, 0);
    expect(calls.filter(([name]) => name === 'arc')).toHaveLength(1); // (nothing done yet: the track alone)
  });
});

describe('settings', () => {
  it('folders by type, site, both or day put a download in a folder of Downloads; one of no known type by site only', () => {
    const now = new Date(2025, 5, 18);
    const video = { url: 'https://www.clips.test/v/1', filename: 'film.mp4' };
    expect(folderFor('type', video)).toBe('Videos');
    expect(folderFor('site', video)).toBe('clips.test');
    expect(folderFor('typeSite', video)).toBe('Videos/clips.test');
    expect(folderFor('siteType', { url: 'https://code.test/x', filename: 'main.py' })).toBe('code.test/Code');
    expect(folderFor('date', video, now)).toBe('2025-06-18');
    expect(folderFor('type', { url: 'https://a.test/', filename: 'thing.xyz' })).toBe('');
    expect(folderFor('typeSite', { url: 'https://a.test/', filename: 'thing.xyz' })).toBe('a.test');
  });

  it('a rule of its own comes first; else the folder mode; off: the browser chooses', () => {
    const rules = cleanRules({ rules: [{ id: 'a', when: 'site', value: 'photos.test', folder: 'Photos/{year}', rename: '', conflict: 'overwrite' }] });
    const now = new Date(2025, 5, 18);
    expect(placeDownload(rules, 'type', { url: 'https://photos.test/a.png', filename: 'a.png' }, now)).toMatchObject({ filename: 'Photos/2025/a.png', conflictAction: 'overwrite' });
    expect(placeDownload(rules, 'type', { url: 'https://other.test/b.png', filename: 'C:\\Downloads\\b.png' }, now)).toEqual({ filename: 'Images/b.png', conflictAction: 'uniquify', rule: null });
    expect(placeDownload(rules, 'off', { url: 'https://other.test/b.png', filename: 'b.png' }, now)).toBeNull();
  });

  it('has a default for each and refuses what isn’t one of its values', () => {
    expect(downloadPreferences({})).toEqual({
      downloadView: 'list', downloadDensity: 'comfortable', downloadColumns: ['site', 'size', 'date'], downloadSort: 'date', downloadSortDirection: 'descending',
      downloadGroup: 'date', downloadPreviews: true, downloadBadge: true, downloadRing: true, downloadIndicator: true, downloadSound: false, downloadToast: false,
      downloadAutoOpen: [], downloadForgetDays: 0, downloadConfirmDelete: true, downloadHideBrowserBar: false,
      downloadToastEvents: ['finished', 'failed', 'interrupted'], downloadToastScope: 'all', downloadAutoResume: true, downloadRetryLimit: 5,
      downloadQueueLimit: 3, downloadWindow: false, downloadWindowFrom: '22:00', downloadWindowTo: '07:00', downloadTurbo: false,
      downloadTurboConnections: 8, downloadTurboMinSize: 5, downloadSpeedLimit: 0, downloadFolders: 'off', downloadAfter: [], downloadQueueDone: 'nothing',
      downloadAudioLanguage: '', downloadSubtitleLanguages: [], downloadMaxHeight: 0, downloadRecordStart: 'now', downloadRecordMinutes: 0, downloadRecordSize: 0,
    });
    expect(downloadPreferences({ downloadView: 'grid', downloadColumns: ['type', 'nope', 'site'], downloadForgetDays: 7, downloadAutoOpen: ['image', 'program'], downloadGroup: 'none' }))
      .toMatchObject({ downloadView: 'grid', downloadColumns: ['site', 'type'], downloadForgetDays: 7, downloadAutoOpen: ['image'], downloadGroup: 'none' });
    expect(downloadPreferences({ downloadView: 'tiles', downloadForgetDays: '7', downloadColumns: 'site' })).toMatchObject({ downloadView: 'list', downloadForgetDays: 0, downloadColumns: ['site', 'size', 'date'] });
  });

  it('lists every setting once, each with a valid default', () => {
    const keys = DOWNLOAD_SETTINGS.flatMap((section) => section.settings.map((setting) => setting.key));
    expect(keys.sort()).toEqual(Object.keys(downloadPreferences()).sort());
    for (const section of DOWNLOAD_SETTINGS) for (const setting of section.settings) {
      const value = downloadPreferences()[setting.key];
      if (setting.kind === 'one') expect(setting.choices).toContain(value);
      if (setting.kind === 'some') expect(value.every((choice) => setting.choices.includes(choice))).toBe(true);
    }
  });
});
