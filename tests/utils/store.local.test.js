// storage.local settings and user data: review/onboarding/nudge counters, snoozed tabs, notes, stars, view, prefs.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { KEY, LIMITS, SNOOZE_ALARM } from '../../utils/constants.js';
import { DEFAULT_ACCENT } from '../../utils/accent.js';

const localArea = chrome.storage.local;
const NOW = 1_800_000_000_000;

let store;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  vi.resetModules();
  store = await import('../../utils/store.js');
});
afterEach(() => vi.useRealTimers());

describe('review counters', () => {
  const empty = { since: NOW, opens: 0, soft: 0, lastSoft: 0, asks: 0, lastAsk: 0, done: false, day: '' };

  it('getReview starts empty and validates every field', async () => {
    expect(await store.getReview()).toEqual(empty);
    localArea._data.set(KEY.REVIEW, 'x');
    expect(await store.getReview()).toEqual(empty);
    localArea._data.set(KEY.REVIEW, { since: 5, opens: 3.7, soft: -1, lastSoft: 'x', asks: Infinity, lastAsk: 9, done: 'yes', day: '2026-1-1' });
    expect(await store.getReview()).toEqual({ since: 5, opens: 3, soft: 0, lastSoft: 0, asks: 0, lastAsk: 9, done: false, day: '2026-1-1' });
    localArea._data.set(KEY.REVIEW, { since: -5, done: true, day: 'x'.repeat(13) });
    expect(await store.getReview()).toEqual({ ...empty, done: true });
  });

  it('updateReview applies the change, cleans and stores the result', async () => {
    const next = await store.updateReview((review) => ({ ...review, opens: review.opens + 1, done: 1 }));
    expect(next).toEqual({ ...empty, opens: 1 });
    expect(localArea._data.get(KEY.REVIEW)).toEqual(next);
  });

  it('concurrent updates are not lost', async () => {
    await Promise.all(Array.from({ length: 10 }, () => store.updateReview((review) => ({ ...review, opens: review.opens + 1 }))));
    expect((await store.getReview()).opens).toBe(10);
  });
});

describe('onboarding flags', () => {
  it('getOnboard validates', async () => {
    expect(await store.getOnboard()).toEqual({ at: 0, flyout: false, tour: false, seen: '' });
    localArea._data.set(KEY.ONBOARD, { at: 'x', flyout: 1, tour: 0, junk: true });
    expect(await store.getOnboard()).toEqual({ at: 0, flyout: true, tour: false, seen: '' });
  });

  it('getOnboard keeps the version whose notes "What’s new" showed last, when it is a version', async () => {
    for (const seen of ['6.24.1', '6.25', '7.0.0-beta.2', '1.0.0.3']) {
      localArea._data.set(KEY.ONBOARD, { at: 5, flyout: true, tour: true, seen });
      expect(await store.getOnboard(), seen).toEqual({ at: 5, flyout: true, tour: true, seen });
    }
    for (const seen of [6, '', 'six', '6.x', '<b>6</b>', null, '1'.repeat(70)]) {
      localArea._data.set(KEY.ONBOARD, { at: 5, flyout: true, tour: true, seen });
      expect((await store.getOnboard()).seen, String(seen)).toBe('');
    }
  });

  it('updateOnboard merges a patch, and writes only what getOnboard reads', async () => {
    await store.updateOnboard({ at: 5 });
    expect(await store.updateOnboard({ tour: true })).toEqual({ at: 5, flyout: false, tour: true, seen: '' });
    expect(await store.getOnboard()).toEqual({ at: 5, flyout: false, tour: true, seen: '' });
    await store.updateOnboard({ seen: 'not a version', junk: 1 });
    expect(localArea._data.get(KEY.ONBOARD)).toEqual({ at: 5, flyout: false, tour: true, seen: '' });
  });

  it('updateOnboard takes a function of the flags as they are', async () => {
    await store.updateOnboard({ tour: true, seen: '6.24.1' });
    const change = vi.fn((onboard) => (onboard.seen ? {} : { seen: '6.20.0' }));
    expect(await store.updateOnboard(change)).toEqual({ at: 0, flyout: false, tour: true, seen: '6.24.1' }); // (one is known: kept)
    expect(change).toHaveBeenCalledWith({ at: 0, flyout: false, tour: true, seen: '6.24.1' });
    await store.updateOnboard({ seen: '' });
    expect(await store.updateOnboard(change)).toEqual({ at: 0, flyout: false, tour: true, seen: '6.20.0' });
  });
});

describe('nudge counters', () => {
  it('getNudge validates', async () => {
    expect(await store.getNudge()).toEqual({ day: '', runs: 0, shown: 0, last: 0, never: false });
    localArea._data.set(KEY.NUDGE, { day: 3, runs: 2.5, shown: -1, last: NOW, never: 'true' });
    expect(await store.getNudge()).toEqual({ day: '', runs: 2, shown: 0, last: NOW, never: false });
  });

  it('updateNudge stores what the change returns', async () => {
    expect(await store.updateNudge((nudge) => ({ ...nudge, runs: nudge.runs + 1, day: 'd' }))).toEqual({ day: 'd', runs: 1, shown: 0, last: 0, never: false });
    await Promise.all([1, 2, 3].map(() => store.updateNudge((nudge) => ({ ...nudge, runs: nudge.runs + 1 }))));
    expect((await store.getNudge()).runs).toBe(4);
  });
});

describe('snoozed tabs', () => {
  const item = (id, at, overrides = {}) => ({ id, url: `https://${id}.com/`, title: id, at, ...overrides });
  const alarm = () => chrome._data.alarms.get(SNOOZE_ALARM);

  it('getSnoozed validates and fills defaults', async () => {
    localArea._data.set(KEY.SNOOZED, [
      item('a', 10, { windowId: 3, pinned: true, t: 4, junk: 1, group: { id: 4, title: 'Work', color: 'blue' } }),
      item('b', 20, { title: 'x'.repeat(400), windowId: -1, pinned: 'yes', t: 'x', group: { title: 5 } }),
      { ...item('c', 30), id: 5 }, { ...item('d', 30), url: 'https://d/' + 'x'.repeat(LIMITS.MAX_URL_KEY) }, item('e', 0), null,
    ]);
    expect(await store.getSnoozed()).toEqual([
      { id: 'a', url: 'https://a.com/', title: 'a', at: 10, windowId: 3, pinned: true, t: 4, group: { id: 4, title: 'Work', color: 'blue' } },
      { id: 'b', url: 'https://b.com/', title: 'x'.repeat(300), at: 20, windowId: null, pinned: false, t: 20, group: null },
    ]);
    localArea._data.set(KEY.SNOOZED, {});
    expect(await store.getSnoozed()).toEqual([]);
  });

  it('addSnoozed appends valid items and sets the alarm to the soonest', async () => {
    const list = await store.addSnoozed([item('a', NOW + 50000), item('b', NOW + 20000), { id: 'bad' }]);
    expect(list.map((x) => x.id)).toEqual(['a', 'b']);
    expect(alarm().scheduledTime).toBe(NOW + 20000);
  });

  it('the alarm is never set in the past', async () => {
    await store.addSnoozed([item('a', NOW - 5000)]);
    expect(alarm().scheduledTime).toBe(NOW + 1000);
  });

  it('addSnoozed keeps the newest MAX_SNOOZED', async () => {
    localArea._data.set(KEY.SNOOZED, Array.from({ length: LIMITS.MAX_SNOOZED }, (unused, i) => item('p' + i, NOW + 1000 + i)));
    const list = await store.addSnoozed([item('new', NOW + 5000)]);
    expect(list).toHaveLength(LIMITS.MAX_SNOOZED);
    expect(list[0].id).toBe('p1');
    expect(list.at(-1).id).toBe('new');
  });

  it('removeSnoozed drops by id, and clears the alarm when none are left', async () => {
    await store.addSnoozed([item('a', NOW + 5000), item('b', NOW + 9000)]);
    expect((await store.removeSnoozed(['a'])).map((x) => x.id)).toEqual(['b']);
    expect(alarm().scheduledTime).toBe(NOW + 9000);
    expect(await store.removeSnoozed(['b'])).toEqual([]);
    expect(alarm()).toBeUndefined();
    expect(chrome.alarms.clear).toHaveBeenCalledWith(SNOOZE_ALARM);
  });

  it('takeDueSnoozed returns the due ones and keeps the rest', async () => {
    await store.addSnoozed([item('a', NOW + 1000), item('b', NOW + 2000), item('c', NOW + 3000)]);
    expect((await store.takeDueSnoozed(NOW + 2000)).map((x) => x.id)).toEqual(['a', 'b']);
    expect((await store.getSnoozed()).map((x) => x.id)).toEqual(['c']);
    expect(alarm().scheduledTime).toBe(NOW + 3000);
    localArea.set.mockClear();
    expect(await store.takeDueSnoozed(NOW + 2500)).toEqual([]);
    expect(localArea.set).not.toHaveBeenCalled(); // nothing due: no write
  });

  it('takeDueSnoozed defaults to now', async () => {
    await store.addSnoozed([item('a', NOW - 1), item('b', NOW + 1)]);
    expect((await store.takeDueSnoozed()).map((x) => x.id)).toEqual(['a']);
  });

  it('takeDueSnoozed takes at most `max`, leaving out the ids in `skip`', async () => {
    await store.addSnoozed([item('a', NOW - 3), item('b', NOW - 2), item('c', NOW - 1), item('d', NOW + 1000)]);
    expect((await store.takeDueSnoozed(NOW, { max: 1, skip: ['a'] })).map((x) => x.id)).toEqual(['b']);
    expect((await store.getSnoozed()).map((x) => x.id)).toEqual(['a', 'c', 'd']); // the rest stay until taken
    expect(alarm().scheduledTime).toBe(NOW + 1000);
    expect(await store.takeDueSnoozed(NOW, { skip: ['a', 'c'] })).toEqual([]);
  });

  it('putBackSnoozed returns a tab that could not be reopened, as it was, once', async () => {
    await store.addSnoozed([item('a', NOW - 1, { windowId: 3 }), item('b', NOW + 5000)]);
    const [dueItem] = await store.takeDueSnoozed(NOW);
    expect(alarm().scheduledTime).toBe(NOW + 5000);
    expect((await store.putBackSnoozed(dueItem)).map((x) => x.id)).toEqual(['b', 'a']);
    expect((await store.getSnoozed()).find((x) => x.id === 'a')).toEqual(dueItem);
    expect(alarm().scheduledTime).toBe(NOW + 1000); // due: the next alarm tries again
    localArea.set.mockClear();
    expect(await store.putBackSnoozed(dueItem)).toHaveLength(2); // there already: not doubled
    expect(await store.putBackSnoozed({ id: 'bad' })).toHaveLength(2);
    expect(localArea.set).not.toHaveBeenCalled();
  });

  it('a failing alarms API does not fail the change', async () => {
    chrome.alarms.create.mockRejectedValueOnce(new Error('no'));
    expect(await store.addSnoozed([item('a', NOW + 1000)])).toHaveLength(1);
  });

  it('concurrent adds are not lost', async () => {
    await Promise.all(['a', 'b', 'c', 'd'].map((id) => store.addSnoozed([item(id, NOW + 1000)])));
    expect(await store.getSnoozed()).toHaveLength(4);
  });
});

describe('notes', () => {
  it('setNote stores trimmed text keyed by normalized URL', async () => {
    const notes = await store.setNote('https://a.com/x/#frag', '  hello  ');
    expect(notes).toEqual({ 'https://a.com/x': { u: 'https://a.com/x/#frag', n: 'hello', t: NOW } });
    expect(await store.getNotes()).toEqual(notes);
  });

  it('caps the text, and empty text removes the note', async () => {
    await store.setNote('https://a.com', 'x'.repeat(LIMITS.NOTE_MAX + 50));
    expect((await store.getNotes())['https://a.com/'].n).toHaveLength(LIMITS.NOTE_MAX);
    expect(await store.setNote('https://a.com', '   ')).toEqual({});
    expect(await store.getNotes()).toEqual({});
  });

  it('does not write when nothing changed or the URL is unusable', async () => {
    await store.setNote('https://a.com', 'hi');
    localArea.set.mockClear();
    await store.setNote('https://a.com/', ' hi ');
    await store.setNote('https://b.com', '');
    expect(await store.setNote('not a url', 'hi')).toHaveProperty(['https://a.com/']);
    expect(localArea.set).not.toHaveBeenCalled();
  });

  it('keeps the newest MAX_NOTES', async () => {
    const many = {};
    for (let i = 0; i < LIMITS.MAX_NOTES; i++) many[`https://p${i}/`] = { u: `https://p${i}/`, n: 'x', t: NOW - 100000 + i };
    localArea._data.set(KEY.NOTES, many);
    const notes = await store.setNote('https://new.com', 'hi');
    expect(Object.keys(notes)).toHaveLength(LIMITS.MAX_NOTES);
    expect(notes).toHaveProperty(['https://new.com/']);
    expect(notes).not.toHaveProperty(['https://p0/']);
  });

  it('getNotes validates', async () => {
    localArea._data.set(KEY.NOTES, {
      'https://a/': { u: 5, n: 'x'.repeat(LIMITS.NOTE_MAX + 1), t: 1 },
      'https://b/': { n: '', t: 1 }, 'https://c/': { n: 'x', t: 0 }, 'https://d/': { n: 3, t: 1 }, 'https://e/': null,
    });
    expect(await store.getNotes()).toEqual({ 'https://a/': { u: '5', n: 'x'.repeat(LIMITS.NOTE_MAX), t: 1 } });
    localArea._data.set(KEY.NOTES, ['x']);
    expect(await store.getNotes()).toEqual({});
  });
});

describe('names given to tabs', () => {
  it('setTitle keeps one line, trimmed, by normalized URL; an empty name takes it off', async () => {
    const titles = await store.setTitle('https://a.com/x/#frag', '  Sprint\n   board  ');
    expect(titles).toEqual({ 'https://a.com/x': { u: 'https://a.com/x/#frag', n: 'Sprint board', t: NOW } });
    expect(await store.getTitles()).toEqual(titles);
    expect(await store.setTitle('https://a.com/x', ' \t ')).toEqual({});
    expect(await store.getTitles()).toEqual({});
  });

  it('caps the name, and writes nothing when nothing changed or the URL is unusable', async () => {
    await store.setTitle('https://a.com', 'y'.repeat(LIMITS.TITLE_MAX + 50));
    expect((await store.getTitles())['https://a.com/'].n).toHaveLength(LIMITS.TITLE_MAX);
    await store.setTitle('https://b.com', 'Bee');
    localArea.set.mockClear();
    await store.setTitle('https://b.com/', ' Bee ');
    await store.setTitle('https://c.com', '');
    expect(await store.setTitle('not a url', 'Name')).toHaveProperty(['https://b.com/']);
    expect(await store.setTitle('https://x.com/' + 'p'.repeat(LIMITS.MAX_URL_KEY), 'Long')).not.toHaveProperty(['https://x.com/' + 'p'.repeat(LIMITS.MAX_URL_KEY)]);
    expect(localArea.set).not.toHaveBeenCalled();
  });

  it('keeps the newest MAX_TITLES', async () => {
    const many = {};
    for (let i = 0; i < LIMITS.MAX_TITLES; i++) many[`https://p${i}/`] = { u: `https://p${i}/`, n: 'name', t: NOW - 100000 + i };
    localArea._data.set(KEY.TITLES, many);
    const titles = await store.setTitle('https://new.com', 'New one');
    expect(Object.keys(titles)).toHaveLength(LIMITS.MAX_TITLES);
    expect(titles).toHaveProperty(['https://new.com/']);
    expect(titles).not.toHaveProperty(['https://p0/']);
  });

  it('getTitles validates', async () => {
    localArea._data.set(KEY.TITLES, {
      'https://a/': { u: 5, n: ' x '.repeat(LIMITS.TITLE_MAX), t: 1 },
      'https://b/': { n: '  ', t: 1 }, 'https://c/': { n: 'x', t: 0 }, 'https://d/': { n: 3, t: 1 }, 'https://e/': null, '': { n: 'x', t: 1 },
    });
    expect(await store.getTitles()).toEqual({ 'https://a/': { u: '5', n: ('x '.repeat(LIMITS.TITLE_MAX)).slice(0, LIMITS.TITLE_MAX).trim(), t: 1 } });
    localArea._data.set(KEY.TITLES, ['x']);
    expect(await store.getTitles()).toEqual({});
  });

  it('mergeTitles (a restore) names the pages that have no name, keeps the ones that have, and never goes past MAX_TITLES', async () => {
    await store.setTitle('https://kept.com', 'Mine');
    const result = await store.mergeTitles([
      { url: 'https://kept.com/', title: 'Theirs', t: NOW - 5 }, { url: 'https://new.com', title: ' New  one ', t: NOW - 10 }, { url: 'https://future.com', title: 'Later', t: NOW + 1000 },
      { url: 'not a url', title: 'x' }, { url: 'https://empty.com', title: '  ' },
    ]);
    expect(result).toEqual({ added: 2, updated: 0, skipped: 3 });
    expect(await store.getTitles()).toEqual({
      'https://kept.com/': { u: 'https://kept.com', n: 'Mine', t: NOW },
      'https://new.com/': { u: 'https://new.com', n: 'New one', t: NOW - 10 },
      'https://future.com/': { u: 'https://future.com', n: 'Later', t: NOW }, // (a time still to come: now)
    });
    const full = {};
    for (let i = 0; i < LIMITS.MAX_TITLES; i++) full[`https://p${i}/`] = { u: `https://p${i}/`, n: 'name', t: NOW - 100000 + i };
    localArea._data.set(KEY.TITLES, full);
    localArea.set.mockClear();
    expect(await store.mergeTitles([{ url: 'https://one-more.com', title: 'More' }])).toEqual({ added: 0, updated: 0, skipped: 1 });
    expect(localArea.set).not.toHaveBeenCalled();
  });
});

describe('stars', () => {
  it('toggleStar stars and unstars by normalized URL', async () => {
    expect(await store.toggleStar('https://a.com/#x', 'A')).toBe(true);
    expect(await store.getStars()).toEqual({ 'https://a.com/': { u: 'https://a.com/#x', ti: 'A', t: NOW } });
    expect(await store.toggleStar('https://a.com', 'A')).toBe(false);
    expect(await store.getStars()).toEqual({});
  });

  it('setStar stars or takes the star off whatever it is now; a page starred already keeps its star as it is, and nothing is written for nothing', async () => {
    expect(await store.setStar('https://a.com/', 'A', false)).toBe(false);
    expect(await store.getStars()).toEqual({});
    expect(await store.setStar('https://a.com/#x', 'A', true)).toBe(true);
    vi.setSystemTime(NOW + 1000);
    localArea.set.mockClear();
    expect(await store.setStar('https://a.com', 'Again', true)).toBe(true);
    expect(localArea.set).not.toHaveBeenCalled();
    expect(await store.getStars()).toEqual({ 'https://a.com/': { u: 'https://a.com/#x', ti: 'A', t: NOW } });
    expect(await store.setStar('https://a.com', 'A', false)).toBe(false);
    expect(await store.getStars()).toEqual({});
    expect(await store.setStar('', 'x', true)).toBe(false);
  });

  it('caps the title, rejects unusable URLs', async () => {
    await store.toggleStar('https://a.com', 'x'.repeat(400));
    expect((await store.getStars())['https://a.com/'].ti).toHaveLength(300);
    expect(await store.toggleStar('', 'x')).toBe(false);
    expect(await store.toggleStar('https://b.com/' + 'x'.repeat(LIMITS.MAX_URL_KEY), 'x')).toBe(false);
  });

  it('keeps the newest MAX_STARS', async () => {
    const many = {};
    for (let i = 0; i < LIMITS.MAX_STARS; i++) many[`https://p${i}/`] = { u: `https://p${i}/`, t: NOW - 100000 + i };
    localArea._data.set(KEY.STARS, many);
    await store.toggleStar('https://new.com', 'N');
    const stars = await store.getStars();
    expect(Object.keys(stars)).toHaveLength(LIMITS.MAX_STARS);
    expect(stars).toHaveProperty(['https://new.com/']);
    expect(stars).not.toHaveProperty(['https://p0/']);
  });

  it('getStars validates', async () => {
    localArea._data.set(KEY.STARS, { 'https://a/': { u: 'https://a/', ti: 7, t: 1 }, 'https://b/': { u: 1, t: 1 }, 'https://c/': { u: 'https://c/', t: -1 }, 'https://d/': 'x' });
    expect(await store.getStars()).toEqual({ 'https://a/': { u: 'https://a/', ti: '7', t: 1 } });
    localArea._data.set(KEY.STARS, []);
    expect(await store.getStars()).toEqual({});
  });

  it('concurrent toggles of different pages are not lost', async () => {
    await Promise.all(['a', 'b', 'c'].map((x) => store.toggleStar(`https://${x}.com`, x)));
    expect(Object.keys(await store.getStars())).toHaveLength(3);
  });
});

const VIEWS = { historyLayout: 'list', historyRange: 'all', bookmarksViewOpen: [], bookmarksViewSelected: '' }; // the History and Bookmarks views' own
describe('view', () => {
  it('SORTS lists the sort orders', () => {
    expect(store.SORTS).toEqual(['recent', 'order', 'name', 'site']);
    expect(Object.isFrozen(store.SORTS)).toBe(true);
  });

  it('SETTINGS_TABS lists the categories of Settings', () => {
    expect(store.SETTINGS_TABS).toEqual(['look', 'cards', 'search', 'palette', 'behave', 'workspaces', 'usage', 'downloads', 'preview', 'storage', 'keys', 'version']);
    expect(Object.isFrozen(store.SETTINGS_TABS)).toBe(true);
  });

  it('getView validates', async () => {
    expect(await store.getView()).toEqual({ sort: 'recent', collapsed: [], settingsTab: 'look', markFolder: '', ...VIEWS });
    localArea._data.set(KEY.VIEW, { sort: 'name', collapsed: ['a', 3, 'x'.repeat(301), 'b'], settingsTab: 'keys', markFolder: '12' });
    expect(await store.getView()).toEqual({ sort: 'name', collapsed: ['a', 'b'], settingsTab: 'keys', markFolder: '12', ...VIEWS });
    localArea._data.set(KEY.VIEW, { sort: 'size', collapsed: 'a', settingsTab: 'colours', markFolder: 'no such id!' });
    expect(await store.getView()).toEqual({ sort: 'recent', collapsed: [], settingsTab: 'look', markFolder: '', ...VIEWS });
    localArea._data.set(KEY.VIEW, { historyQuery: 'x'.repeat(300), historyLayout: 'grid', historyRange: 'week', bmvQ: 7, bookmarksViewOpen: ['1', 'bad id!', 5, '22'], bookmarksViewSelected: '9' });
    expect(await store.getView()).toMatchObject({ historyLayout: 'grid', historyRange: 'week', bookmarksViewOpen: ['1', '22'], bookmarksViewSelected: '9' });
    expect('histQ' in (await store.getView()) || 'bmvQ' in (await store.getView())).toBe(false); // (the searches aren't kept)
    localArea._data.set(KEY.VIEW, { historyLayout: 'tiles', historyRange: 'year', bookmarksViewSelected: 'no!' });
    expect(await store.getView()).toMatchObject({ historyLayout: 'list', historyRange: 'all', bookmarksViewSelected: '' });
    // saved before the fields had their full names: still read, and written back under the new ones
    localArea._data.set(KEY.VIEW, { histLayout: 'grid', histRange: 'month', bmvOpen: ['3'], bmvSel: '4' });
    expect(await store.getView()).toMatchObject({ historyLayout: 'grid', historyRange: 'month', bookmarksViewOpen: ['3'], bookmarksViewSelected: '4' });
    await store.updateView({ sort: 'name' });
    expect(Object.keys(localArea._data.get(KEY.VIEW)).filter((name) => ['histLayout', 'histRange', 'bmvOpen', 'bmvSel'].includes(name))).toEqual([]);
    localArea._data.set(KEY.VIEW, { settingsTab: ['keys'] });
    expect((await store.getView()).settingsTab).toBe('look');
    localArea._data.set(KEY.VIEW, { collapsed: Array.from({ length: LIMITS.MAX_COLLAPSED + 5 }, (unused, i) => 'c' + i) });
    expect((await store.getView()).collapsed).toHaveLength(LIMITS.MAX_COLLAPSED);
  });

  it('updateView merges and keeps the newest MAX_COLLAPSED', async () => {
    expect(await store.updateView({ sort: 'order' })).toEqual({ sort: 'order', collapsed: [], settingsTab: 'look', markFolder: '', ...VIEWS });
    const collapsed = Array.from({ length: LIMITS.MAX_COLLAPSED + 5 }, (unused, i) => 'c' + i);
    const next = await store.updateView({ collapsed });
    expect(next.sort).toBe('order');
    expect(next.collapsed).toEqual(collapsed.slice(5));
    expect(localArea._data.get(KEY.VIEW)).toEqual(next);
  });
});

describe('prefs', () => {
  const defaults = {
    lang: 'auto', startup: false, cardSize: 'default', accent: DEFAULT_ACCENT, allWindows: false, theme: 'system',
    pinnedFirst: true, showClosed: true, showSnoozed: true, showAge: true, showGroups: true, groupWrap: false, ownWindow: false, titleLines: 2,
    searchHistory: true, searchBookmarks: true, lite: false, iconTips: 0,
    searchPages: true, searchArchive: true, searchClosed: true, searchLimit: 14, showSiteTags: true,
    markUpdated: true, markUnseen: true, learnSearch: true, autoSleep: 0, autoArchive: 0,     noDuplicates: false, pageKeys: true, pageToolKeys: {}, browserMenus: true, jsonViewer: true,
    workspaceWindow: 'current', workspaceJoin: 'join', workspaceLeave: 'keep', workspaceLazy: true, workspaceFollow: true, showWorkspaceTags: true,
    animations: true, showNumbers: true, showPlayer: true, showWeather: true, weatherPlace: null, weatherUnits: 'auto', showWindowList: true,
    cardButtons: 'hover', cardPicture: 'shot', pictureHeight: 'tall', cardSpacing: 'comfortable', textSize: 'normal', showHost: 'auto',
    showFavicons: true, showTags: true, showNotePreview: true, showUsedTime: false, showGroupEdge: true, dimAsleep: true,
    paletteTheme: 'match', palettePosition: 'top', paletteWidth: 'normal', paletteDensity: 'comfortable', paletteIcons: true, paletteSubtitles: true, paletteFooter: true,
    paletteGrouping: true, paletteNumbers: true, paletteHints: true, paletteShowRecent: true, paletteRemember: false, paletteScope: 'all', paletteWebKeywords: true,
    palettePinned: [], paletteKeys: {}, highlightToolbar: true, selectionInsights: true, askAssistant: 'claude', translateTo: 'auto', convertCurrency: 'auto',
    pictureInPictureOnSwitch: false, pictureInPictureCloseOnReturn: true, pictureInPictureEverywhere: false, pictureInPictureSkipButtons: true,
    usageTracking: true, usageIdle: 2, usageAudible: true, usageDays: 90, weekStart: 'auto', focusMinutes: 25, breakMinutes: 5, focusRounds: 1,
    focusSites: [], usageLimits: {}, limitMore: 1, usageHidden: [],
    downloadView: 'list', downloadDensity: 'comfortable', downloadColumns: ['site', 'size', 'date'], downloadSort: 'date', downloadSortDirection: 'descending', downloadGroup: 'date',
    downloadPreviews: true, downloadBadge: true, downloadRing: true, downloadIndicator: true, downloadSound: false, downloadToast: false, downloadAutoOpen: [],
    downloadForgetDays: 0, downloadConfirmDelete: true, downloadHideBrowserBar: false,
    downloadToastEvents: ['finished', 'failed', 'interrupted'], downloadToastScope: 'all', downloadAutoResume: true, downloadRetryLimit: 5, downloadQueueLimit: 3,
    downloadWindow: false, downloadWindowFrom: '22:00', downloadWindowTo: '07:00', downloadTurbo: false, downloadTurboConnections: 8, downloadTurboMinSize: 5,
    downloadSpeedLimit: 0, downloadFolders: 'off', downloadAfter: [], downloadQueueDone: 'nothing',
    downloadAudioLanguage: '', downloadSubtitleLanguages: [], downloadMaxHeight: 0, downloadRecordStart: 'now', downloadRecordMinutes: 0, downloadRecordSize: 0,
    linkPreview: true, linkPreviewTrigger: 'shift-click', linkPreviewHoverDelay: 500, linkPreviewSize: 'remember', linkPreviewPosition: 'center',
    linkPreviewBackdrop: true, linkPreviewTheme: 'page', linkPreviewOffSites: [], linkPreviewNewTab: 'next', linkPreviewPerSite: false,
    pictureSide: 2048, updateCheck: true, updateDaily: false, keepHidden: true, hideScope: 'site',
  };
  const SWITCHES = ['pinnedFirst', 'showClosed', 'showSnoozed', 'showAge', 'showGroups', 'searchHistory', 'searchBookmarks', 'searchPages', 'searchArchive', 'searchClosed', 'showSiteTags', 'markUpdated', 'markUnseen', 'learnSearch', 'pageKeys', 'browserMenus', 'jsonViewer', 'animations', 'showNumbers', 'showPlayer', 'showWeather', 'showWindowList', 'workspaceLazy', 'workspaceFollow', 'showWorkspaceTags',
    'showFavicons', 'showTags', 'showNotePreview', 'showGroupEdge', 'dimAsleep', 'paletteIcons', 'paletteSubtitles', 'paletteFooter', 'paletteGrouping', 'paletteNumbers', 'paletteHints', 'paletteShowRecent', 'paletteWebKeywords', 'highlightToolbar', 'selectionInsights',
    'pictureInPictureCloseOnReturn', 'pictureInPictureSkipButtons', 'usageTracking', 'usageAudible', 'updateCheck']; // on unless set to false
  // Settings -> Cards: each choice list, its first the default.
  const CARD_CHOICES = { cardSize: 'CARD_SIZE_CHOICES', cardButtons: 'CARD_BUTTON_CHOICES', cardPicture: 'CARD_PICTURE_CHOICES', pictureHeight: 'PICTURE_HEIGHT_CHOICES', cardSpacing: 'CARD_SPACING_CHOICES', textSize: 'TEXT_SIZE_CHOICES', showHost: 'SHOW_HOST_CHOICES' };

  it('defaults', async () => {
    expect(await store.getPreferences()).toEqual(defaults);
  });

  it('accepts every valid value', async () => {
    for (const lang of ['auto', 'en', 'el', 'de', 'it', 'fr', 'es', 'ru', 'ar', 'he', 'ro']) { localArea._data.set(KEY.PREFERENCES, { lang }); expect((await store.getPreferences()).lang).toBe(lang); }
    for (const cardSize of ['small', 'large', 'list']) { localArea._data.set(KEY.PREFERENCES, { cardSize }); expect((await store.getPreferences()).cardSize).toBe(cardSize); }
    for (const [key, list] of Object.entries(CARD_CHOICES)) {
      expect(store[list][0], key).toBe(defaults[key]);
      for (const value of store[list]) { localArea._data.set(KEY.PREFERENCES, { [key]: value }); expect((await store.getPreferences())[key], key).toBe(value); }
    }
    expect([store.CARD_BUTTON_CHOICES, store.CARD_PICTURE_CHOICES, store.PICTURE_HEIGHT_CHOICES, store.CARD_SPACING_CHOICES, store.TEXT_SIZE_CHOICES, store.SHOW_HOST_CHOICES])
      .toEqual([['hover', 'always', 'close', 'none'], ['shot', 'icon', 'none'], ['tall', 'short'], ['comfortable', 'compact'], ['normal', 'small', 'large'], ['auto', 'always', 'never']]);
    for (const theme of ['dark', 'light', 'system', 'midnight', 'ocean', 'forest', 'paper', 'contrast']) { localArea._data.set(KEY.PREFERENCES, { theme }); expect((await store.getPreferences()).theme).toBe(theme); }
    for (const searchLimit of store.SEARCH_LIMITS) { localArea._data.set(KEY.PREFERENCES, { searchLimit }); expect((await store.getPreferences()).searchLimit).toBe(searchLimit); }
    for (const autoSleep of store.AUTO_SLEEP_MINUTES) { localArea._data.set(KEY.PREFERENCES, { autoSleep }); expect((await store.getPreferences()).autoSleep).toBe(autoSleep); }
    for (const autoArchive of store.AUTO_ARCHIVE_DAYS) { localArea._data.set(KEY.PREFERENCES, { autoArchive }); expect((await store.getPreferences()).autoArchive).toBe(autoArchive); }
    localArea._data.set(KEY.PREFERENCES, { keepHidden: false, hideScope: 'page' });
    expect(await store.getPreferences()).toMatchObject({ keepHidden: false, hideScope: 'page' });
    localArea._data.set(KEY.PREFERENCES, { noDuplicates: true });
    expect((await store.getPreferences()).noDuplicates).toBe(true);
    for (const pictureSide of [1024, 2048, 4096]) { localArea._data.set(KEY.PREFERENCES, { pictureSide }); expect((await store.getPreferences()).pictureSide).toBe(pictureSide); }
    for (const pictureSide of [1000, '2048', 0]) { localArea._data.set(KEY.PREFERENCES, { pictureSide }); expect((await store.getPreferences()).pictureSide).toBe(2048); }
    for (const workspaceWindow of store.WORKSPACE_WINDOW_CHOICES) { localArea._data.set(KEY.PREFERENCES, { workspaceWindow }); expect((await store.getPreferences()).workspaceWindow).toBe(workspaceWindow); }
    for (const workspaceJoin of store.WORKSPACE_JOIN_CHOICES) { localArea._data.set(KEY.PREFERENCES, { workspaceJoin }); expect((await store.getPreferences()).workspaceJoin).toBe(workspaceJoin); }
    for (const workspaceLeave of store.WORKSPACE_LEAVE_CHOICES) { localArea._data.set(KEY.PREFERENCES, { workspaceLeave }); expect((await store.getPreferences()).workspaceLeave).toBe(workspaceLeave); }
    expect([store.WORKSPACE_WINDOW_CHOICES, store.WORKSPACE_JOIN_CHOICES, store.WORKSPACE_LEAVE_CHOICES]).toEqual([['current', 'new'], ['join', 'keep', 'off'], ['keep', 'sleep', 'close']]); // (the first: the default)
    localArea._data.set(KEY.PREFERENCES, { startup: true, allWindows: true, accent: '#abcdef', groupWrap: true, lite: true, showUsedTime: true, pictureInPictureOnSwitch: true, pictureInPictureEverywhere: true, updateDaily: true });
    expect(await store.getPreferences()).toEqual({ ...defaults, startup: true, allWindows: true, accent: '#ABCDEF', groupWrap: true, lite: true, showUsedTime: true, pictureInPictureOnSwitch: true, pictureInPictureEverywhere: true, updateDaily: true });
    localArea._data.set(KEY.PREFERENCES, { ...Object.fromEntries(SWITCHES.map((switchName) => [switchName, false])), ownWindow: true, titleLines: 1, iconTips: 3 });
    expect(await store.getPreferences()).toEqual({ ...defaults, ...Object.fromEntries(SWITCHES.map((switchName) => [switchName, false])), ownWindow: true, titleLines: 1, iconTips: 3 });
  });

  it('replaces every invalid field with its default', async () => {
    localArea._data.set(KEY.PREFERENCES, { lang: 'pt', startup: 'true', cardSize: 'huge', accent: 'red', allWindows: 1, theme: 'neon', lite: 'yes', junk: 1, pictureInPictureOnSwitch: 'yes', pictureInPictureEverywhere: 1, updateDaily: 'yes', keepHidden: 'no', hideScope: 'domain' });
    expect(await store.getPreferences()).toEqual(defaults);
    localArea._data.set(KEY.PREFERENCES, { accent: '#abc' });
    expect((await store.getPreferences()).accent).toBe(DEFAULT_ACCENT);
    localArea._data.set(KEY.PREFERENCES, { ...Object.fromEntries(SWITCHES.map((switchName) => [switchName, 'false'])), ownWindow: 'true', titleLines: 3, iconTips: -1 });
    expect(await store.getPreferences()).toEqual(defaults);
    for (const iconTips of [1.5, '2', null]) { localArea._data.set(KEY.PREFERENCES, { iconTips }); expect((await store.getPreferences()).iconTips).toBe(0); }
    localArea._data.set(KEY.PREFERENCES, { titleLines: '1' });
    expect((await store.getPreferences()).titleLines).toBe(2);
    for (const searchLimit of [0, 13, '8', 1000]) { localArea._data.set(KEY.PREFERENCES, { searchLimit }); expect((await store.getPreferences()).searchLimit).toBe(14); }
    localArea._data.set(KEY.PREFERENCES, { autoSleep: 5, autoArchive: '7', noDuplicates: 'yes' });
    expect(await store.getPreferences()).toMatchObject({ autoSleep: 0, autoArchive: 0, noDuplicates: false });
    localArea._data.set(KEY.PREFERENCES, { workspaceWindow: 'other', workspaceJoin: true, workspaceLeave: 'Close' });
    expect(await store.getPreferences()).toMatchObject({ workspaceWindow: 'current', workspaceJoin: 'join', workspaceLeave: 'keep' });
    localArea._data.set(KEY.PREFERENCES, { pageToolKeys: { qr: 'Control+Alt+Shift+X', outline: '', scan: 'Alt+Q', ruler: 'Control+Alt+Y' } });
    expect((await store.getPreferences()).pageToolKeys).toEqual({ qr: 'Control+Alt+Shift+X', outline: '' });
    localArea._data.set(KEY.PREFERENCES, { askAssistant: 'chatgpt', translateTo: 'zh-Hant', convertCurrency: 'JPY' });
    expect(await store.getPreferences()).toMatchObject({ askAssistant: 'chatgpt', translateTo: 'zh-Hant', convertCurrency: 'JPY' });
    localArea._data.set(KEY.PREFERENCES, { askAssistant: 'bard', translateTo: 'xx', convertCurrency: 'jpy' });
    expect(await store.getPreferences()).toMatchObject({ askAssistant: 'claude', translateTo: 'auto', convertCurrency: 'auto' });
    // The weather's place: only what utils/weather.js cleanPlace keeps (a name and real coordinates); units from WEATHER_UNITS.
    const athens = { id: 264371, name: 'Athens', country: 'Greece', countryCode: 'GR', region: 'Attica', latitude: 37.98376, longitude: 23.72784, timezone: 'Europe/Athens' };
    localArea._data.set(KEY.PREFERENCES, { weatherPlace: athens, weatherUnits: 'imperial' });
    expect(await store.getPreferences()).toMatchObject({ weatherPlace: { name: 'Athens', latitude: 37.9838, longitude: 23.7278 }, weatherUnits: 'imperial' });
    localArea._data.set(KEY.PREFERENCES, { weatherPlace: { name: 'Nowhere', latitude: 200, longitude: 0 }, weatherUnits: 'kelvin' });
    expect(await store.getPreferences()).toMatchObject({ weatherPlace: null, weatherUnits: 'auto' });
    localArea._data.set(KEY.PREFERENCES, { cardButtons: 'never', cardPicture: 'SHOT', pictureHeight: 2, cardSpacing: null, textSize: 'huge', showHost: true, showUsedTime: 'true', cardSize: 'medium' });
    expect(await store.getPreferences()).toEqual(defaults);
  });

  it('Time on sites’: its choices, the site lists (cleaned, once) and the daily limits (a whole number of minutes, weekdays)', async () => {
    localArea._data.set(KEY.PREFERENCES, { usageIdle: 5, usageDays: 365, weekStart: 'sunday', focusMinutes: 50, breakMinutes: 0, focusRounds: 4, limitMore: 2 });
    expect(await store.getPreferences()).toMatchObject({ usageIdle: 5, usageDays: 365, weekStart: 'sunday', focusMinutes: 50, breakMinutes: 0, focusRounds: 4, limitMore: 2 });
    localArea._data.set(KEY.PREFERENCES, { usageIdle: 3, usageDays: '90', weekStart: 'friday', focusMinutes: 0, breakMinutes: 61, focusRounds: 1.5, limitMore: 5 });
    expect(await store.getPreferences()).toEqual(defaults);
    localArea._data.set(KEY.PREFERENCES, { focusSites: ['WWW.YouTube.com', 'https://youtube.com/watch', 'not a site', 7], usageHidden: 'x.com' });
    expect(await store.getPreferences()).toMatchObject({ focusSites: ['youtube.com'], usageHidden: [] });
    localArea._data.set(KEY.PREFERENCES, { usageLimits: { 'www.reddit.com': { minutes: 30, days: [5, 1, 1, 9] }, 'x.com': { minutes: 20, days: [0, 1, 2, 3, 4, 5, 6] }, 'a.com': { minutes: 0 }, 'b.com': { minutes: 1.5 }, '???': { minutes: 5 } } });
    expect((await store.getPreferences()).usageLimits).toEqual({ 'reddit.com': { minutes: 30, days: [1, 5] }, 'x.com': { minutes: 20, days: [] } });
  });

  it('updatePrefs merges a patch; reads validate it', async () => {
    expect(await store.updatePreferences({ theme: 'light' })).toEqual({ ...defaults, theme: 'light' });
    await store.updatePreferences({ startup: true });
    expect(await store.getPreferences()).toEqual({ ...defaults, theme: 'light', startup: true });
    await store.updatePreferences({ theme: 'bogus' });
    expect((await store.getPreferences()).theme).toBe('system');
    await store.updatePreferences({ iconTips: 1, showAge: false });
    expect(await store.getPreferences()).toMatchObject({ iconTips: 1, showAge: false, startup: true });
  });

  it('the command palette’s: its choices (the first the default), your pins (valid ids, once, capped) and shortcuts (one action per key)', async () => {
    const PALETTE_CHOICES = { paletteTheme: 'PALETTE_THEME_CHOICES', palettePosition: 'PALETTE_POSITION_CHOICES', paletteWidth: 'PALETTE_WIDTH_CHOICES', paletteDensity: 'PALETTE_DENSITY_CHOICES', paletteScope: 'PALETTE_SCOPE_CHOICES' };
    for (const [key, list] of Object.entries(PALETTE_CHOICES)) {
      expect(store[list][0], key).toBe(defaults[key]);
      for (const value of store[list]) { localArea._data.set(KEY.PREFERENCES, { [key]: value }); expect((await store.getPreferences())[key], key).toBe(value); }
      localArea._data.set(KEY.PREFERENCES, { [key]: 'bogus' });
      expect((await store.getPreferences())[key], key).toBe(defaults[key]);
    }
    expect(store.PALETTE_THEME_CHOICES).toHaveLength(6); // its own colours, and five themes
    localArea._data.set(KEY.PREFERENCES, { paletteRemember: true, palettePinned: ['reload', 'reload', 'Bad Id', 7, 'new-tab', ...Array.from({ length: 30 }, (_, i) => 'pin-' + i)] });
    const kept = await store.getPreferences();
    expect(kept.paletteRemember).toBe(true);
    expect(kept.palettePinned.slice(0, 3)).toEqual(['reload', 'new-tab', 'pin-0']);
    expect(kept.palettePinned).toHaveLength(LIMITS.PALETTE_PINNED);
    localArea._data.set(KEY.PREFERENCES, { paletteKeys: { reload: 'Control+Shift+R', 'new-tab': 'Control+Shift+R', zoom: 'Alt+F2', bad: 'Shift+D', worse: 'D', 'Bad Id': 'Alt+D', mac: 'Control+Alt+Shift+9' } });
    expect((await store.getPreferences()).paletteKeys).toEqual({ reload: 'Control+Shift+R', zoom: 'Alt+F2', mac: 'Control+Alt+Shift+9' });
    for (const paletteKeys of [null, [], 'Alt+D']) { localArea._data.set(KEY.PREFERENCES, { paletteKeys }); expect((await store.getPreferences()).paletteKeys).toEqual({}); }
    expect(['Control+K', 'Alt+F12', 'Control+Shift+1'].map(store.isPaletteCombo)).toEqual([true, true, true]);
    expect(['Shift+K', 'K', 'Control+F13', 'Control+ArrowUp', 'Alt+Control+K', ''].map(store.isPaletteCombo)).toEqual([false, false, false, false, false, false]);
  });

  it('the link preview’s: its choices (the first the default), the sites it is off on (hosts, once each, capped)', async () => {
    const PREVIEW_CHOICES = { linkPreviewTrigger: 'LINK_PREVIEW_TRIGGERS', linkPreviewHoverDelay: 'LINK_PREVIEW_HOVER_DELAYS', linkPreviewSize: 'LINK_PREVIEW_SIZES', linkPreviewPosition: 'LINK_PREVIEW_POSITIONS', linkPreviewTheme: 'LINK_PREVIEW_THEMES', linkPreviewNewTab: 'LINK_PREVIEW_NEW_TAB_PLACES' };
    for (const [key, list] of Object.entries(PREVIEW_CHOICES)) {
      for (const value of store[list]) { localArea._data.set(KEY.PREFERENCES, { [key]: value }); expect((await store.getPreferences())[key], key).toBe(value); }
      localArea._data.set(KEY.PREFERENCES, { [key]: 'bogus' });
      expect((await store.getPreferences())[key], key).toBe(defaults[key]);
    }
    expect(store.LINK_PREVIEW_TRIGGERS[0]).toBe('shift-click');
    localArea._data.set(KEY.PREFERENCES, { linkPreview: false, linkPreviewBackdrop: false, linkPreviewPerSite: true });
    expect(await store.getPreferences()).toMatchObject({ linkPreview: false, linkPreviewBackdrop: false, linkPreviewPerSite: true });
    localArea._data.set(KEY.PREFERENCES, { linkPreview: 'no', linkPreviewBackdrop: 0, linkPreviewPerSite: 'yes' });
    expect(await store.getPreferences()).toMatchObject({ linkPreview: true, linkPreviewBackdrop: true, linkPreviewPerSite: false });
    localArea._data.set(KEY.PREFERENCES, { linkPreviewOffSites: ['WWW.Example.com', 'example.com', 'https://news.site.org/a?b', 'not a site', 7, ...Array.from({ length: 300 }, (_, i) => `s${i}.test`)] });
    const sites = (await store.getPreferences()).linkPreviewOffSites;
    expect(sites.slice(0, 3)).toEqual(['example.com', 'news.site.org', 's0.test']);
    expect(sites).toHaveLength(200);
    localArea._data.set(KEY.PREFERENCES, { linkPreviewOffSites: 'example.com' });
    expect((await store.getPreferences()).linkPreviewOffSites).toEqual([]);
  });

  it('concurrent updates are not lost', async () => {
    await Promise.all([store.updatePreferences({ theme: 'light' }), store.updatePreferences({ startup: true }), store.updatePreferences({ lang: 'ru' })]);
    expect(await store.getPreferences()).toEqual({ ...defaults, theme: 'light', startup: true, lang: 'ru' });
  });
});

describe('the command palette’s recent actions', () => {
  it('getPaletteRecent: valid ids only, no repeats, capped', async () => {
    expect(await store.getPaletteRecent()).toEqual([]);
    localArea._data.set(KEY.PALETTE_RECENT, 'zoom-in');
    expect(await store.getPaletteRecent()).toEqual([]);
    localArea._data.set(KEY.PALETTE_RECENT, ['zoom-in', 'zoom-in', 5, 'Bad Id', '<x>', 'new-tab', 'a', 'b', 'c', 'd', 'e', 'f']);
    expect(await store.getPaletteRecent()).toEqual(['zoom-in', 'new-tab', 'a', 'b', 'c', 'd'].slice(0, LIMITS.PALETTE_RECENT));
  });

  it('notePaletteRecent puts an id first, once, and keeps at most PALETTE_RECENT', async () => {
    for (const id of ['a', 'b', 'c', 'd', 'e', 'f', 'g']) await store.notePaletteRecent(id);
    expect(await store.notePaletteRecent('c')).toEqual(['c', 'g', 'f', 'e', 'd', 'b'].slice(0, LIMITS.PALETTE_RECENT));
    expect(localArea._data.get(KEY.PALETTE_RECENT)[0]).toBe('c');
    expect(await store.notePaletteRecent('Not valid!')).toEqual(localArea._data.get(KEY.PALETTE_RECENT)); // nothing written
  });

  it('what was typed: newest first, trimmed, once, capped; blank or too long is not kept; forgetPaletteHistory forgets both', async () => {
    expect(await store.getPaletteQueries()).toEqual([]);
    await store.notePaletteQuery(' yt cats ');
    await store.notePaletteQuery('2+2');
    expect(await store.notePaletteQuery('yt cats')).toEqual(['yt cats', '2+2']);
    expect(await store.notePaletteQuery('   ')).toEqual(['yt cats', '2+2']);
    expect(await store.notePaletteQuery('x'.repeat(LIMITS.PALETTE_QUERY_LENGTH + 1))).toEqual(['yt cats', '2+2']);
    for (let i = 0; i < LIMITS.PALETTE_QUERIES + 5; i++) await store.notePaletteQuery('q' + i);
    expect(await store.getPaletteQueries()).toHaveLength(LIMITS.PALETTE_QUERIES);
    localArea._data.set(KEY.PALETTE_QUERIES, ['a', 'a', 5, '', 'b']);
    expect(await store.getPaletteQueries()).toEqual(['a', 'b']);
    await store.notePaletteRecent('reload');
    await store.forgetPaletteHistory();
    expect([await store.getPaletteQueries(), await store.getPaletteRecent()]).toEqual([[], []]);
  });
});

describe('"Recently closed" entries removed from the list', () => {
  it('closedKey: the page\'s normalized address, "w:" before it for a closed window', () => {
    expect(store.closedKey({ kind: 'tab', url: 'https://a.com/x/#top' })).toBe('https://a.com/x');
    expect(store.closedKey({ kind: 'window', url: 'https://a.com/' })).toBe('w:https://a.com/');
  });

  it('hideClosed keeps the newest time per key; with `show` it forgets them again', async () => {
    expect(await store.getClosedHidden()).toEqual({});
    await store.hideClosed({ a: NOW - 100 });
    await store.hideClosed({ a: NOW - 500, b: NOW - 200 });
    expect(await store.getClosedHidden()).toEqual({ a: NOW - 100, b: NOW - 200 });
    expect(await store.hideClosed({ a: 0 }, true)).toEqual({ b: NOW - 200 });
  });

  it('getClosedHidden validates and drops what is older than a month; at most MAX_CLOSED_HIDDEN are kept', async () => {
    localArea._data.set(KEY.CLOSED_HIDDEN, { old: NOW - LIMITS.CLOSED_HIDDEN_TIME_TO_LIVE_MILLISECONDS - 1, bad: 'x', ok: NOW - 1000 });
    expect(await store.getClosedHidden()).toEqual({ ok: NOW - 1000 });
    const many = Object.fromEntries(Array.from({ length: LIMITS.MAX_CLOSED_HIDDEN + 5 }, (unused, i) => ['k' + i, NOW - i]));
    const kept = await store.hideClosed(many);
    expect(Object.keys(kept)).toHaveLength(LIMITS.MAX_CLOSED_HIDDEN);
    expect(kept.k0).toBe(NOW); // the newest stay
  });
});

describe('notes on bookmarks', () => {
  it('are kept by bookmark id, not by address; an empty text removes one', async () => {
    let notes = await store.putBookmarkNotes({ 11: { n: ' read later ', u: 'https://a.example/' }, 12: { n: 'other', u: 'https://a.example/' } });
    expect(notes[11]).toMatchObject({ n: 'read later', u: 'https://a.example/' });
    expect(notes[12].n).toBe('other'); // the same address, its own note
    notes = await store.setBookmarkNote('11', '');
    expect(notes[11]).toBe(undefined);
    expect(Object.keys(await store.getBookmarkNotes())).toEqual(['12']);
  });

});
