// Settings -> Storage: what each feature keeps, how full each place is, and the clean-ups.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('../../utils/photo-editor/autosave.js', () => ({ sessionBytes: vi.fn(async () => 0), clearSession: vi.fn(async () => {}) }));
const autosave = await import('../../utils/photo-editor/autosave.js');
const {
  isQuotaError, featureOf, entryBytes, measureArea, storageUsage, storageWarnings, storageFullness, cleanStorage, STORAGE_CLEANUPS, STORAGE_FEATURES, turboFiles,
} = await import('../../utils/storage-usage.js');

const local = chrome.storage.local;
const DAY = 24 * 60 * 60 * 1000;

// The origin private file system, with these files in it (name -> size): its removals noted.
function fileSystem(files) {
  const removed = [];
  const root = {
    async *entries() { for (const [name, size] of Object.entries(files)) yield [name, { kind: 'file', getFile: async () => ({ size }) }]; },
    removeEntry: async (name) => { removed.push(name); delete files[name]; },
  };
  Object.defineProperty(navigator, 'storage', { configurable: true, value: { getDirectory: async () => root, estimate: async () => ({ usage: 900, quota: 1000 }) } });
  return removed;
}
afterEach(() => { delete navigator.storage; autosave.sessionBytes.mockImplementation(async () => 0); });

describe('a write refused for want of room', () => {
  it('is told apart from other failures (Chrome’s, IndexedDB’s, the file system’s, Firefox’s)', () => {
    expect(isQuotaError(new Error('QUOTA_BYTES quota exceeded'))).toBe(true);
    expect(isQuotaError({ name: 'QuotaExceededError', message: 'The quota has been exceeded.' })).toBe(true);
    expect(isQuotaError(new Error('NS_ERROR_DOM_QUOTA_REACHED'))).toBe(true);
    expect(isQuotaError('Disk full')).toBe(true);
    expect(isQuotaError(new Error('Extension context invalidated.'))).toBe(false);
    expect(isQuotaError(null)).toBe(false);
  });
});

describe('the features', () => {
  it('each key of storage.local is one feature’s; what none claims is "other"', () => {
    expect(STORAGE_FEATURES.map((feature) => feature.id)).toEqual(['notes', 'stickyNotes', 'drawings', 'siteCode', 'requestRules', 'closedTabs', 'downloads', 'photoEditor', 'caches', 'usage', 'other']);
    expect(['notes', 'stars', 'highlights'].map(featureOf)).toEqual(['notes', 'notes', 'notes']);
    expect(['drawings', 'dw:a.example/', 'dwi:abcdef12', 'dwt:a.example/'].map(featureOf)).toEqual(['drawings', 'drawings', 'drawings', 'drawings']);
    expect(['closedlog', 'snoozed', 'turboJobs', 'pv:https://a/', 'pvhd:https://a/', 'pvidx', 'dwp:abcdef12', 'ud:2026-01-02', 'prefs', 'popupPositions', 'stickyNotes', 'siteCode', 'hiddenElements', 'requestRules'].map(featureOf))
      .toEqual(['closedTabs', 'closedTabs', 'downloads', 'caches', 'caches', 'caches', 'caches', 'usage', 'other', 'other', 'stickyNotes', 'siteCode', 'siteCode', 'requestRules']);
  });

  it('measures each one as the browser counts (its key and its JSON, in UTF-8), with the browser’s count or without it', async () => {
    await local.set({ notes: { a: 'ü' }, closedlog: [1, 2], prefs: { theme: 'dark' } });
    const expected = { notes: entryBytes('notes', { a: 'ü' }), closedTabs: entryBytes('closedlog', [1, 2]), other: entryBytes('prefs', { theme: 'dark' }) };
    expect(entryBytes('notes', { a: 'ü' })).toBe(5 + '{"a":"ü"}'.length + 1);
    const total = Object.values(expected).reduce((sum, bytes) => sum + bytes, 0);
    expect(await measureArea(local)).toEqual({ total, features: expected });
    const { getBytesInUse, getKeys, get, set, remove } = local;
    expect(await measureArea({ get, set, remove })).toEqual({ total, features: expected }); // (Firefox: no getBytesInUse)
    expect(await measureArea({ get, getKeys, getBytesInUse: async () => { throw new Error('no'); } })).toEqual({ total, features: expected });
    expect(getBytesInUse).toBeTypeOf('function');
  });

  it('the whole picture: every feature in order, the turbo files and the photo editor’s work counted, each place and its quota', async () => {
    fileSystem({ 'turbo-job1': 4000, 'other.bin': 7 });
    autosave.sessionBytes.mockImplementation(async () => 1234);
    await local.set({ drawings: { x: 1 }, 'dwi:abcdef12': 'data:image/png;base64,AAAA' });
    await chrome.storage.session.set({ a: 'b' });
    const usage = await storageUsage();
    expect(usage.features.map((feature) => feature.id)).toEqual(STORAGE_FEATURES.map((feature) => feature.id));
    const bytes = Object.fromEntries(usage.features.map((feature) => [feature.id, feature.bytes]));
    expect(bytes.drawings).toBe(entryBytes('drawings', { x: 1 }) + entryBytes('dwi:abcdef12', 'data:image/png;base64,AAAA'));
    expect(bytes.downloads).toBe(4000);
    expect(bytes.photoEditor).toBe(1234);
    expect(bytes.notes).toBe(0);
    expect(usage.total).toBe(Object.values(bytes).reduce((sum, value) => sum + value, 0));
    expect(usage.local).toEqual({ bytes: bytes.drawings, quota: null }); // unlimitedStorage: no fixed limit
    expect(usage.session).toEqual({ bytes: entryBytes('a', 'b'), quota: 10 * 1024 * 1024 });
    expect(usage.origin).toEqual({ bytes: 900, quota: 1000 });
  });
});

describe('the warnings', () => {
  it('a place past 80% of its quota, the fullest first; none without a quota', () => {
    expect(storageWarnings({ local: { bytes: 9, quota: null }, session: { bytes: 79, quota: 100 }, origin: { bytes: 0, quota: 0 } })).toEqual([]);
    expect(storageWarnings({ local: { bytes: 85, quota: 100 }, session: { bytes: 99, quota: 100 }, origin: { bytes: 2000, quota: 1000 } }))
      .toEqual([{ place: 'origin', ratio: 1 }, { place: 'session', ratio: 0.99 }, { place: 'local', ratio: 0.85 }]);
  });

  it('read quickly as the switcher opens', async () => {
    expect(await storageFullness()).toEqual([]);
    fileSystem({});
    expect(await storageFullness()).toEqual([{ place: 'origin', ratio: 0.9 }]);
    vi.spyOn(chrome.storage.session, 'getBytesInUse').mockResolvedValue(9.5 * 1024 * 1024);
    expect((await storageFullness()).map((warning) => warning.place)).toEqual(['session', 'origin']);
  });
});

describe('cleaning up', () => {
  beforeEach(() => vi.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 3, 10)));
  afterEach(() => vi.restoreAllMocks());

  it('is there for these features only', async () => {
    expect(STORAGE_CLEANUPS).toEqual(['closedTabs', 'photoEditor', 'downloads', 'drawings', 'caches']);
    await expect(cleanStorage('notes')).rejects.toThrow('no such cleanup');
  });

  it('closed tabs: the recently closed list (and what was hidden from it); snoozed tabs stay', async () => {
    await local.set({ closedlog: [{ url: 'https://a/' }, { url: 'https://b/' }], closedHidden: { x: 1 }, snoozed: [{ id: 's' }] });
    expect(await cleanStorage('closedTabs')).toBe(2);
    expect(await local.get(null)).toEqual({ snoozed: [{ id: 's' }] });
  });

  it('the photo editor: its unsaved work', async () => {
    autosave.sessionBytes.mockImplementation(async () => 500);
    expect(await cleanStorage('photoEditor')).toBe(1);
    expect(autosave.clearSession).toHaveBeenCalled();
    autosave.sessionBytes.mockImplementation(async () => 0);
    expect(await cleanStorage('photoEditor')).toBe(0);
  });

  it('downloads: the finished records, old sources and the turbo files no download has; what is still going stays', async () => {
    const removed = fileSystem({ 'turbo-live': 10, 'turbo-gone': 20, 'notes.txt': 5 });
    const now = Date.now();
    await local.set({ downloaded: ['a', 'b', 'c'], downloadSources: { 1: { job: 'x', at: now - DAY }, 2: { job: 'y', at: now - 30 * DAY } }, turboJobs: [{ id: 'live' }], downloadRules: [{ id: 'r' }] });
    expect(await cleanStorage('downloads')).toBe(3 + 1 + 1);
    expect(removed).toEqual(['turbo-gone']);
    expect(await local.get(null)).toEqual({ downloadSources: { 1: { job: 'x', at: now - DAY } }, turboJobs: [{ id: 'live' }], downloadRules: [{ id: 'r' }] });
    expect((await turboFiles()).map((file) => file.name)).toEqual(['turbo-live']);
  });

  it('drawings: pictures no drawing shows, and pages and thumbnails of no drawing; every drawing stays whole', async () => {
    await local.set({
      drawings: { 'a.example/': { url: 'https://a.example/', count: 1 } },
      'dw:a.example/': { items: [], images: { used1234: 10 } }, 'dwt:a.example/': '<svg/>', 'dwi:used1234': 'data:image/png;base64,AA',
      'dw:gone.example/': { items: [], images: { gone1234: 10 } }, 'dwt:gone.example/': '<svg/>', 'dwi:gone1234': 'data:image/png;base64,AA', 'dwi:lost1234': 'data:image/png;base64,AA',
      'dwp:used1234': 'data:image/png;base64,A', 'dwp:gone1234': 'data:image/png;base64,A',
    });
    expect(await cleanStorage('drawings')).toBe(5);
    expect(Object.keys(await local.get(null)).sort()).toEqual(['drawings', 'dw:a.example/', 'dwi:used1234', 'dwp:used1234', 'dwt:a.example/']);
    expect(await cleanStorage('drawings')).toBe(0);
  });

  it('caches: the screenshots, the drawings’ pictures in small and the lookups (made again when needed), counted by screenshot; nothing else', async () => {
    await local.set({ 'pv:https://a/': 'x', 'pv:https://b/': 'y', 'pvhd:https://a/': 'z', 'dwp:abcdef12': 'w', pvidx: {}, weather: {}, notes: { a: 1 } });
    expect(await cleanStorage('caches')).toBe(2);
    expect(await local.get(null)).toEqual({ notes: { a: 1 } });
  });
});
