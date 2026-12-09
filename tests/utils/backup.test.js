// Backup & Restore (utils/backup.js): the zip (made and read back, stored or deflated), the backup's files, and above
// all the restore's promise: nothing that is there is ever deleted, nothing is ever made twice, a backup's notes go on
// the same pages and bookmarks (over the ones there), and restoring the same backup again changes nothing.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { LIMITS } from '../../utils/constants.js';

const localArea = chrome.storage.local;
const NOW = Date.now();
let backup, store;
beforeEach(async () => {
  backup = await import('../../utils/backup.js');
  store = await import('../../utils/store.js');
});

// ---- a profile: bookmarks (bar: Docs, Work/[Wiki]; other: Recipes, the archive [Kept]), notes, stars, snoozed tabs
function seedProfile() {
  const docs = chrome._addBookmark({ parentId: '1', title: 'Docs', url: 'https://docs.example/' });
  const work = chrome._addBookmark({ parentId: '1', title: 'Work' });
  const wiki = chrome._addBookmark({ parentId: work.id, title: 'Wiki', url: 'https://wiki.example/' });
  const recipes = chrome._addBookmark({ parentId: '2', title: 'Recipes', url: 'https://food.example/' });
  const archiveFolder = chrome._addBookmark({ parentId: '2', title: 'Tabs Archive' });
  const kept = chrome._addBookmark({ parentId: archiveFolder.id, title: 'Kept', url: 'https://kept.example/' });
  return { docs, work, wiki, recipes, archiveFolder, kept };
}
async function seedData(profile) {
  await localArea.set({
    notes: { 'https://note.example/': { u: 'https://note.example/', n: 'tab note', t: NOW } },
    titles: { 'https://named.example/': { u: 'https://named.example/', n: 'My name', t: NOW } },
    bmNotes: { [profile.wiki.id]: { u: 'https://wiki.example/', n: 'wiki note', t: NOW } },
    stars: { 'https://star.example/': { u: 'https://star.example/', ti: 'Star', t: NOW } },
    snoozed: [{ id: 's1', url: 'https://later.example/', title: 'Later', at: NOW + 864e5, windowId: 1, pinned: false, t: NOW, group: null }],
    prefs: { theme: 'light', accent: '#F87171', cardSize: 'small' },
  });
}
// Every bookmark: "path > title url", sorted (the tree as text, to compare).
function allMarks() {
  const out = [];
  const walk = (node, path) => { for (const child of node.children || []) { if (child.url) out.push([...path, child.title].join(' > ') + ' ' + child.url); else walk(child, [...path, child.title]); } };
  walk(chrome._data.bookmarks, []);
  return out.sort();
}
const folders = () => { const out = []; const walk = (node, path) => { for (const child of node.children || []) if (!child.url) { out.push([...path, child.title].join(' > ')); walk(child, [...path, child.title]); } }; walk(chrome._data.bookmarks, []); return out.sort(); };
const asFiles = (files) => new Map(files.map((file) => [file.name, typeof file.data === 'string' ? file.data : new TextDecoder().decode(file.data)]));
async function backupOfProfile() {
  const profile = seedProfile();
  await seedData(profile);
  const { files } = await backup.makeBackup({ version: '9.9.9' });
  return { m: profile, files, data: backup.readBackup(asFiles(files)) };
}
// A fresh profile (Chrome's own empty folders and nothing stored), as on another computer.
function freshProfile() { chrome._reset(); }

describe('making a backup', () => {
  it('is named windowful-tabs-backup-<date> and has one "backup" folder with a JSON file per kind', async () => {
    expect(backup.backupName(new Date(2026, 9, 21))).toBe('windowful-tabs-backup-2026-10-21');
    const { files } = await backupOfProfile();
    expect(files.map((file) => file.name)).toEqual(['backup/info.json', 'backup/settings.json', 'backup/notes.json', 'backup/titles.json', 'backup/bookmark-notes.json',
      'backup/stars.json', 'backup/bookmarks.json', 'backup/archive.json', 'backup/snoozed.json', 'backup/workspaces.json', 'backup/highlights.json', 'backup/sticky-notes.json',
      'backup/drawings.json', 'backup/snippets.json', 'backup/form-sets.json', 'backup/site-code.json', 'backup/hidden-elements.json', 'backup/request-rules.json',
      'backup/environments.json', 'backup/watches.json', 'backup/download-rules.json', 'backup/download-plan.json', 'backup/auto-rules.json', 'backup/download-settings.json', 'backup/responsive-devices.json']);
    const info = JSON.parse(files[0].data);
    expect(info).toMatchObject({ app: 'Windowful tabs', version: '9.9.9', schema: backup.BACKUP_SCHEMA });
  });

  it('holds every kind of data: notes, names given to tabs, bookmark notes (by address and folder), stars, bookmarks, the archive, snoozed tabs, settings', async () => {
    const { data } = await backupOfProfile();
    expect(data.notes).toEqual([{ url: 'https://note.example/', note: 'tab note', t: NOW }]);
    expect(data.titles).toEqual([{ url: 'https://named.example/', title: 'My name', t: NOW }]);
    expect(data['bookmark-notes']).toEqual([{ url: 'https://wiki.example/', title: 'Wiki', path: ['Bookmarks bar', 'Work'], note: 'wiki note', t: NOW }]);
    expect(data.stars).toEqual([{ url: 'https://star.example/', title: 'Star', t: NOW }]);
    expect(data.archive.map((x) => x.url)).toEqual(['https://kept.example/']);
    expect(data.snoozed).toEqual([{ url: 'https://later.example/', title: 'Later', at: NOW + 864e5, pinned: false, group: null }]);
    expect(data.settings).toMatchObject({ theme: 'light', accent: '#F87171', cardSize: 'small' });
    expect(data.settings.iconTips).toBe(undefined);
    const bar = data.bookmarks.find((x) => x.type === 'bookmarks-bar');
    expect(bar.children).toEqual([{ title: 'Docs', url: 'https://docs.example/' }, { title: 'Work', children: [{ title: 'Wiki', url: 'https://wiki.example/' }] }]);
  });

  it('readBackup takes the files from the folder chosen (any path before "backup/"), leaves broken or other files out', () => {
    const got = backup.readBackup(new Map([['Downloads/backup/notes.json', '[]'], ['Downloads/backup/stars.json', '{bad json'], ['Downloads/backup/notes.txt', 'x'], ['Downloads\\backup\\snoozed.json', '[]']]));
    expect(Object.keys(got).sort()).toEqual(['notes', 'snoozed']);
    expect(Object.keys(backup.readBackup(new Map([['notes.json', '[]']])))).toEqual(['notes']); // the backup folder itself chosen
    expect(() => backup.readBackup(new Map([['backup/info.json', '{}']]))).toThrow(); // nothing to restore
    expect(() => backup.readBackup(new Map([['photo.json', '{}']]))).toThrow();
  });
});

describe('restoring', () => {
  it('into an empty profile: everything comes back as it was', async () => {
    const { data } = await backupOfProfile();
    const before = { marks: allMarks(), folders: folders() };
    freshProfile();
    const result = await backup.restoreBackup(data);
    expect(allMarks()).toEqual(before.marks);
    expect(folders()).toEqual(before.folders);
    expect(result.bookmarks).toEqual({ added: 4, updated: 0, skipped: 0 });
    expect(result.folders.added).toBe(2); // Work, Tabs Archive
    expect(result.archive).toEqual({ added: 0, updated: 0, skipped: 1 }); // (in the bookmarks already)
    expect(Object.values(await store.getNotes()).map((x) => x.n)).toEqual(['tab note']);
    expect(await store.getTitles()).toEqual({ 'https://named.example/': { u: 'https://named.example/', n: 'My name', t: NOW } });
    expect(result.titles).toEqual({ added: 1, updated: 0, skipped: 0 });
    expect(Object.values(await store.getStars()).map((x) => x.u)).toEqual(['https://star.example/']);
    expect((await store.getSnoozed()).map((x) => x.url)).toEqual(['https://later.example/']);
    // the bookmark note is on the new Wiki bookmark (its new id)
    const wiki = (await chrome.bookmarks.search({ url: 'https://wiki.example/' }))[0];
    expect((await store.getBookmarkNotes())[wiki.id].n).toBe('wiki note');
    expect(result.settings).toBe(false);
    expect((await store.getPreferences()).theme).toBe('system'); // settings only when asked
  });

  it('restoring the same backup again changes nothing: no duplicates of anything', async () => {
    const { data } = await backupOfProfile();
    await backup.restoreBackup(data); // into the same profile it came from
    const once = { marks: allMarks(), folders: folders(), notes: await store.getNotes(), bookmarkNotes: await store.getBookmarkNotes(), stars: await store.getStars(), snoozed: await store.getSnoozed() };
    const result = await backup.restoreBackup(data);
    expect(allMarks()).toEqual(once.marks);
    expect(folders()).toEqual(once.folders);
    expect(Object.keys(await store.getNotes())).toEqual(Object.keys(once.notes));
    expect(Object.keys(await store.getBookmarkNotes())).toEqual(Object.keys(once.bookmarkNotes));
    expect(Object.keys(await store.getStars())).toEqual(Object.keys(once.stars));
    expect((await store.getSnoozed()).length).toBe(once.snoozed.length);
    for (const field of ['bookmarks', 'folders', 'archive', 'notes', 'titles', 'bookmarkNotes', 'stars', 'snoozed']) expect(result[field].added, field).toBe(0);
  });

  it('never deletes: what is here and not in the backup stays, untouched', async () => {
    const { data } = await backupOfProfile();
    freshProfile();
    const mine = chrome._addBookmark({ parentId: '1', title: 'Mine', url: 'https://mine.example/' });
    const myFolder = chrome._addBookmark({ parentId: '2', title: 'Projects' });
    chrome._addBookmark({ parentId: myFolder.id, title: 'Plan', url: 'https://plan.example/' });
    await localArea.set({
      notes: { 'https://mynote.example/': { u: 'https://mynote.example/', n: 'my note', t: NOW } },
      bmNotes: { [mine.id]: { u: 'https://mine.example/', n: 'mine note', t: NOW } },
      stars: { 'https://mystar.example/': { u: 'https://mystar.example/', ti: 'Mine', t: NOW } },
      snoozed: [{ id: 'm1', url: 'https://mysnooze.example/', title: 'Mine', at: NOW + 3600e3, windowId: 1, pinned: false, t: NOW, group: null }],
      prefs: { theme: 'dark' },
    });
    await backup.restoreBackup(data);
    expect(allMarks()).toEqual(expect.arrayContaining(['Bookmarks bar > Mine https://mine.example/', 'Other bookmarks > Projects > Plan https://plan.example/']));
    expect((await store.getNotes())['https://mynote.example/'].n).toBe('my note');
    expect((await store.getBookmarkNotes())[mine.id].n).toBe('mine note');
    expect((await store.getStars())['https://mystar.example/']).toBeTruthy();
    expect((await store.getSnoozed()).map((x) => x.url)).toContain('https://mysnooze.example/');
    expect((await store.getPreferences()).theme).toBe('dark');
  });

  it('a bookmark of an address that is bookmarked anywhere already is not made again', async () => {
    const { data } = await backupOfProfile();
    freshProfile();
    const there = chrome._addBookmark({ parentId: '2', title: 'My docs', url: 'https://docs.example/' }); // in another folder
    const result = await backup.restoreBackup(data);
    expect((await chrome.bookmarks.search({ url: 'https://docs.example/' })).map((x) => x.id)).toEqual([there.id]);
    expect(result.bookmarks.skipped).toBe(1);
  });

  it('a folder is the one of the same name in the same place: no second "Work"', async () => {
    const { data } = await backupOfProfile();
    freshProfile();
    const work = chrome._addBookmark({ parentId: '1', title: 'Work' });
    chrome._addBookmark({ parentId: work.id, title: 'Board', url: 'https://board.example/' });
    await backup.restoreBackup(data);
    expect(folders().filter((x) => x === 'Bookmarks bar > Work')).toHaveLength(1);
    expect(allMarks()).toEqual(expect.arrayContaining(['Bookmarks bar > Work > Board https://board.example/', 'Bookmarks bar > Work > Wiki https://wiki.example/']));
  });

  it('the backup\'s notes go over the ones there: on the same page, and on the same bookmark', async () => {
    const { data } = await backupOfProfile();
    freshProfile();
    const wiki = chrome._addBookmark({ parentId: '1', title: 'Work' });
    const wikiBookmark = chrome._addBookmark({ parentId: wiki.id, title: 'Wiki', url: 'https://wiki.example/' });
    await localArea.set({
      notes: { 'https://note.example/': { u: 'https://note.example/', n: 'old tab note', t: NOW } },
      bmNotes: { [wikiBookmark.id]: { u: 'https://wiki.example/', n: 'old wiki note', t: NOW } },
    });
    const result = await backup.restoreBackup(data);
    expect((await store.getNotes())['https://note.example/'].n).toBe('tab note');
    expect((await store.getBookmarkNotes())[wikiBookmark.id].n).toBe('wiki note');
    expect(result.notes).toMatchObject({ updated: 1 });
    expect(result.bookmarkNotes).toMatchObject({ updated: 1 });
  });

  it('a bookmark note goes on the bookmark of that address in that folder, when there are several', async () => {
    const { data } = await backupOfProfile();
    freshProfile();
    const other = chrome._addBookmark({ parentId: '2', title: 'Wiki elsewhere', url: 'https://wiki.example/' });
    const work = chrome._addBookmark({ parentId: '1', title: 'Work' });
    const right = chrome._addBookmark({ parentId: work.id, title: 'Wiki', url: 'https://wiki.example/' });
    await backup.restoreBackup(data);
    const notes = await store.getBookmarkNotes();
    expect(notes[right.id].n).toBe('wiki note');
    expect(notes[other.id]).toBe(undefined);
  });

  it('the caps never drop what is there: what doesn\'t fit is left out', async () => {
    const { data } = await backupOfProfile();
    freshProfile();
    const stars = {}, notes = {};
    for (let i = 0; i < LIMITS.MAX_STARS; i++) stars[`https://s${i}.example/`] = { u: `https://s${i}.example/`, ti: '', t: NOW - i };
    for (let i = 0; i < LIMITS.MAX_NOTES; i++) notes[`https://n${i}.example/`] = { u: `https://n${i}.example/`, n: 'n' + i, t: NOW - i };
    await localArea.set({ stars, notes });
    const result = await backup.restoreBackup(data);
    expect(Object.keys(await store.getStars())).toHaveLength(LIMITS.MAX_STARS);
    expect(Object.keys(await store.getStars())).toEqual(Object.keys(stars)); // every one that was there
    expect(Object.keys(await store.getNotes()).sort()).toEqual(Object.keys(notes).sort());
    expect(result.stars).toEqual({ added: 0, updated: 0, skipped: 1 });
    expect(result.notes).toEqual({ added: 0, updated: 0, skipped: 1 });
  });

  it('snoozed tabs: one of a page snoozed already is skipped, one whose time has passed too (it would open at once)', async () => {
    freshProfile();
    await localArea.set({ snoozed: [{ id: 'x', url: 'https://same.example/', title: 'Same', at: NOW + 1000e3, windowId: 1, pinned: false, t: NOW, group: null }] });
    const result = await backup.restoreBackup({ snoozed: [
      { url: 'https://same.example/', title: 'Same', at: NOW + 5000e3 },
      { url: 'https://past.example/', title: 'Past', at: NOW - 1000 },
      { url: 'https://new.example/', title: 'New', at: NOW + 2000e3, pinned: true },
    ] });
    const list = await store.getSnoozed();
    expect(list.map((x) => x.url).sort()).toEqual(['https://new.example/', 'https://same.example/']);
    expect(list.find((x) => x.url === 'https://same.example/').at).toBe(NOW + 1000e3); // the one there, as it was
    expect(result.snoozed).toEqual({ added: 1, updated: 0, skipped: 2 });
  });

  it('settings only when asked, and only the ones Windowful tabs knows', async () => {
    const { data } = await backupOfProfile();
    freshProfile();
    data.settings.evil = 'x';
    const result = await backup.restoreBackup(data, { settings: true });
    expect(result.settings).toBe(true);
    const preferences = await store.getPreferences();
    expect(preferences).toMatchObject({ theme: 'light', accent: '#F87171', cardSize: 'small' });
    expect((await localArea.get('prefs')).prefs.evil).toBe(undefined);
  });

  it('a name given to a tab here stays (the backup’s goes only on pages that have none)', async () => {
    const { data } = await backupOfProfile();
    freshProfile();
    await localArea.set({ titles: { 'https://named.example/': { u: 'https://named.example/', n: 'Our name', t: NOW } } });
    data.titles.push({ url: 'https://other.example/', title: 'Other', t: NOW }, { url: 'not a url', title: 'x' }, { url: 'https://empty.example/', title: '  ' }, { url: 'https://number.example/', title: 5 }, null);
    const result = await backup.restoreBackup(data);
    expect(Object.fromEntries(Object.entries(await store.getTitles()).map(([url, name]) => [url, name.n]))).toEqual({ 'https://named.example/': 'Our name', 'https://other.example/': 'Other' });
    expect(result.titles).toEqual({ added: 1, updated: 0, skipped: 5 });
  });

  it('broken entries are left out, the rest restored, nothing thrown', async () => {
    freshProfile();
    const result = await backup.restoreBackup({
      notes: [null, { url: 'not a url', note: 'x' }, { url: 'https://ok.example/', note: 7 }, { url: 'https://ok.example/', note: 'fine' }],
      stars: ['x', { url: 5 }, { url: 'https://star.example/', title: 'S' }],
      bookmarks: [{ type: 'bookmarks-bar', children: [{ title: 'Bad', url: 'javascript' }, { title: 'Good', url: 'https://good.example/' }, 'junk'] }],
      snoozed: [{ url: 'https://z.example/' }],
      'bookmark-notes': [{ url: 'https://good.example/', note: '' }],
    });
    expect(Object.values(await store.getNotes()).map((x) => x.n)).toEqual(['fine']);
    expect(Object.keys(await store.getStars())).toEqual(['https://star.example/']);
    expect(allMarks()).toEqual(['Bookmarks bar > Good https://good.example/']);
    expect(result.bookmarks).toEqual({ added: 1, updated: 0, skipped: 1 });
  });

  it('the whole way round: a zip made here, restored on a fresh profile, gives the same data', async () => {
    const { files } = await backupOfProfile();
    const before = { marks: allMarks(), notes: await store.getNotes(), stars: await store.getStars() };
    const zip = backup.zipFiles(files);
    freshProfile();
    await backup.restoreBackup(backup.readBackup(await backup.unzipFiles(zip)));
    expect(allMarks()).toEqual(before.marks);
    expect(Object.keys(await store.getNotes())).toEqual(Object.keys(before.notes));
    expect(Object.keys(await store.getStars())).toEqual(Object.keys(before.stars));
  });
});

describe('restoring: the hard cases', () => {
  const sum = (x) => x.added + x.updated + x.skipped;
  const roundTrip = async () => { const { files } = await backup.makeBackup(); const data = backup.readBackup(asFiles(files)); freshProfile(); return data; };

  it('a folder of several backups gives the newest one, never a mix', () => {
    const got = backup.readBackup(new Map([
      ['Downloads/windowful-tabs-backup-2026-09-01/backup/info.json', JSON.stringify({ made: '2026-09-01T10:00:00Z' })],
      ['Downloads/windowful-tabs-backup-2026-09-01/backup/notes.json', '["old"]'],
      ['Downloads/windowful-tabs-backup-2026-09-01/backup/stars.json', '["old"]'],
      ['Downloads/windowful-tabs-backup-2026-10-21/backup/info.json', JSON.stringify({ made: '2026-10-21T10:00:00Z' })],
      ['Downloads/windowful-tabs-backup-2026-10-21/backup/notes.json', '["new"]'],
    ]));
    expect(got.notes).toEqual(['new']);
    expect(got.stars).toBe(undefined); // not the older one's
  });

  it('addresses are told apart exactly: #inbox and #sent are two bookmarks, each with its own note', async () => {
    const inbox = chrome._addBookmark({ parentId: '1', title: 'Inbox', url: 'https://mail.example/#inbox' });
    chrome._addBookmark({ parentId: '1', title: 'Sent', url: 'https://mail.example/#sent' });
    chrome._addBookmark({ parentId: '1', title: 'Slash', url: 'https://mail.example/a/' });
    chrome._addBookmark({ parentId: '1', title: 'No slash', url: 'https://mail.example/a' });
    const before = allMarks();
    const data = await roundTrip();
    await backup.restoreBackup(data);
    expect(allMarks()).toEqual(before);
    // and a note for #sent never lands on #inbox
    freshProfile();
    const mine = chrome._addBookmark({ parentId: '1', title: 'Inbox', url: inbox.url });
    await localArea.set({ bmNotes: { [mine.id]: { u: inbox.url, n: 'my inbox note', t: NOW } } });
    await backup.restoreBackup({ bookmarks: [{ type: 'bookmarks-bar', children: [{ title: 'Sent', url: 'https://mail.example/#sent' }] }],
      'bookmark-notes': [{ url: 'https://mail.example/#sent', path: ['Bookmarks bar'], note: 'sent note' }] });
    const notes = await store.getBookmarkNotes();
    expect(notes[mine.id].n).toBe('my inbox note');
    expect(Object.values(notes).map((x) => x.n).sort()).toEqual(['my inbox note', 'sent note']);
  });

  it('a page kept in two folders comes back in both, each with its own note; again, nothing more', async () => {
    const folderA = chrome._addBookmark({ parentId: '1', title: 'A' }), folderB = chrome._addBookmark({ parentId: '1', title: 'B' });
    const bookmarkInFolderA = chrome._addBookmark({ parentId: folderA.id, title: 'X', url: 'https://x.example/' });
    const bookmarkInFolderB = chrome._addBookmark({ parentId: folderB.id, title: 'X', url: 'https://x.example/' });
    await localArea.set({ bmNotes: { [bookmarkInFolderA.id]: { u: bookmarkInFolderA.url, n: 'note A', t: NOW }, [bookmarkInFolderB.id]: { u: bookmarkInFolderB.url, n: 'note B', t: NOW } } });
    const before = allMarks();
    const data = await roundTrip();
    const result = await backup.restoreBackup(data);
    expect(allMarks()).toEqual(before);
    expect(result.bookmarkNotes.added).toBe(2);
    const notes = await store.getBookmarkNotes();
    const noteIn = async (folder) => { const [folderNode] = (await chrome.bookmarks.getChildren('1')).filter((child) => child.title === folder); return notes[(await chrome.bookmarks.getChildren(folderNode.id))[0].id].n; };
    expect([await noteIn('A'), await noteIn('B')]).toEqual(['note A', 'note B']);
    await backup.restoreBackup(data);
    expect(allMarks()).toEqual(before);
  });

  it('two restores at once make nothing twice', async () => {
    const data = { bookmarks: [{ type: 'bookmarks-bar', children: [{ title: 'F', children: [{ title: 'A', url: 'https://a.example/' }] }, { title: 'B', url: 'https://b.example/' }] }],
      archive: [{ url: 'https://arch.example/', title: 'Arch' }] };
    await Promise.all([backup.restoreBackup(data), backup.restoreBackup(data)]);
    expect(allMarks()).toEqual(['Bookmarks bar > B https://b.example/', 'Bookmarks bar > F > A https://a.example/', 'Other bookmarks > Tabs Archive > Arch https://arch.example/']);
    expect(folders()).toEqual(['Bookmarks bar', 'Bookmarks bar > F', 'Other bookmarks', 'Other bookmarks > Tabs Archive']);
  });

  it('a folder moved since doesn\'t come back empty; one empty in the backup does', async () => {
    const work = chrome._addBookmark({ parentId: '2', title: 'Work' });
    chrome._addBookmark({ parentId: work.id, title: 'Wiki', url: 'https://wiki.example/' });
    const result = await backup.restoreBackup({ bookmarks: [{ type: 'bookmarks-bar', children: [{ title: 'Work', children: [{ title: 'Wiki', url: 'https://wiki.example/' }] }, { title: 'Empty', children: [] }] }] });
    expect(folders()).toEqual(['Bookmarks bar', 'Bookmarks bar > Empty', 'Other bookmarks', 'Other bookmarks > Work']);
    expect(result.folders).toEqual({ added: 1, updated: 0, skipped: 1 });
    expect(result.bookmarks).toEqual({ added: 0, updated: 0, skipped: 1 });
  });

  it('a bookmark Chrome refuses is left out, and the rest is still restored', async () => {
    const real = chrome.bookmarks.create;
    chrome.bookmarks.create = async (properties) => { if (properties.url !== undefined) new URL(properties.url); return real(properties); }; // like Chrome: "Invalid URL."
    let result;
    try {
      result = await backup.restoreBackup({ bookmarks: [{ type: 'bookmarks-bar', children: [{ title: 'Bad', url: 'http://' }, { title: 'Good', url: 'https://good.example/' }] }],
        notes: [{ url: 'https://n.example/', note: 'n' }] });
    } finally { chrome.bookmarks.create = real; }
    expect(allMarks()).toEqual(['Bookmarks bar > Good https://good.example/']);
    expect(result.bookmarks).toEqual({ added: 1, updated: 0, skipped: 1 });
    expect(Object.keys(await store.getNotes())).toEqual(['https://n.example/']);
  });

  it('managed bookmarks (an organization\'s) are never copied', async () => {
    const result = await backup.restoreBackup({ bookmarks: [{ type: 'managed', title: 'Company', children: [{ title: 'Intranet', url: 'https://intra.example/' }] }] });
    expect(allMarks()).toEqual([]);
    expect(result.bookmarks.skipped).toBe(1);
  });

  it('every entry is counted: broken ones and a second note for the same page as left out', async () => {
    const result = await backup.restoreBackup({ notes: [null, { url: 'bad', note: 'x' }, { url: 'https://ok.example/', note: 7 }, { url: 'https://ok.example/', note: 'fine' }, { url: 'https://ok.example/', note: 'again' }],
      stars: ['x', { url: 5 }, { url: 'https://star.example/' }], snoozed: [{ url: 'https://z.example/', at: String(NOW + 1e7) }, { url: 'https://y.example/', at: NOW + 1e7 }],
      archive: [{ url: 'nope' }, { url: 'https://a.example/' }] });
    expect([sum(result.notes), sum(result.stars), sum(result.snoozed), sum(result.archive)]).toEqual([5, 3, 2, 2]);
    expect(result.notes).toEqual({ added: 1, updated: 0, skipped: 4 });
    expect((await store.getNotes())['https://ok.example/'].n).toBe('fine');
  });

  it('bookmarks deep in folders come back too', async () => {
    let node = { title: 'leaf', url: 'https://deep.example/' };
    for (let i = 45; i > 0; i--) node = { title: 'f' + i, children: [node] };
    const result = await backup.restoreBackup({ bookmarks: [{ type: 'bookmarks-bar', children: [node] }] });
    expect(result.bookmarks.added).toBe(1);
    expect(allMarks()).toHaveLength(1);
  });

  it('settings: only valid values; an invalid one leaves the current setting as it is', async () => {
    await localArea.set({ prefs: { theme: 'dark', titleLines: 1, accent: '#F87171' } });
    await backup.restoreBackup({ settings: { theme: 'purple', titleLines: '1', accent: '#abcdef', showAge: false, lang: 'el', bogus: 1 }, notes: [] }, { settings: true });
    const preferences = await store.getPreferences();
    expect([preferences.theme, preferences.titleLines, preferences.accent, preferences.showAge, preferences.lang]).toEqual(['dark', 1, '#ABCDEF', false, 'el']);
    expect('bogus' in preferences).toBe(false);
  });

  it('notes keep the time they were written', async () => {
    const bookmark = chrome._addBookmark({ parentId: '1', title: 'M', url: 'https://m.example/' });
    await localArea.set({ notes: { 'https://n.example/': { u: 'https://n.example/', n: 'n', t: 1000 } }, bmNotes: { [bookmark.id]: { u: bookmark.url, n: 'b', t: 2000 } } });
    await backup.restoreBackup(await roundTrip());
    expect((await store.getNotes())['https://n.example/'].t).toBe(1000);
    expect(Object.values(await store.getBookmarkNotes())[0].t).toBe(2000);
  });
});

describe('workspaces and the newer settings', () => {
  const SHOP = { id: 'shop', name: 'Shop', color: 'green', key: 1, icon: '🛒', tabs: [{ id: 'pr', url: 'https://dev.azure.com/contoso/Shop/pr/1', title: 'PR 1', pinned: true, used: 5 }], sites: ['dev.azure.com/contoso/shop'], groups: ['Release'], pinned: true };
  it('a backup has the workspaces and their tabs (without this computer’s ids); a restore adds those whose name isn’t here, once', async () => {
    await localArea.set({ workspaces: { list: [SHOP], current: 'shop' } });
    const { files } = await backup.makeBackup({ version: '9.9.9' });
    const data = backup.readBackup(asFiles(files));
    expect(data.workspaces).toEqual([{ name: 'Shop', color: 'green', key: 1, icon: '🛒', tabs: [{ url: 'https://dev.azure.com/contoso/Shop/pr/1', title: 'PR 1', pinned: true }], sites: ['dev.azure.com/contoso/shop'], groups: ['Release'], pinned: true }]);
    freshProfile();
    await localArea.set({ workspaces: { list: [{ ...SHOP, id: 'mine', name: 'Mine', key: 1 }], current: null } });
    const result = await backup.restoreBackup(data);
    expect(result.workspaces).toEqual({ added: 1, updated: 0, skipped: 0 });
    const { getWorkspaces } = await import('../../utils/workspaces.js');
    const { list } = await getWorkspaces();
    expect(list.map((x) => [x.name, x.key, x.icon])).toEqual([['Mine', 1, '🛒'], ['Shop', 0, '🛒']]); // (its key was taken here)
    expect(list[1].tabs).toEqual([{ id: expect.any(String), url: 'https://dev.azure.com/contoso/Shop/pr/1', title: 'PR 1', pinned: true, used: 0 }]);
    expect((await backup.restoreBackup(data)).workspaces).toEqual({ added: 0, updated: 0, skipped: 1 });
  });
  it('a restore gives one of the same name the tabs it doesn’t have; an older backup’s pages are tabs', async () => {
    await localArea.set({ workspaces: { list: [SHOP], current: null } });
    const older = { workspaces: [{ name: 'Shop', color: 'green', key: 1, sites: [], groups: [], pinned: false, pages: ['https://dev.azure.com/contoso/Shop/pr/1', 'https://board.example/'] }] };
    expect((await backup.restoreBackup(older)).workspaces).toEqual({ added: 0, updated: 1, skipped: 0 });
    const { getWorkspaces } = await import('../../utils/workspaces.js');
    expect((await getWorkspaces()).list[0].tabs.map((x) => x.url)).toEqual(['https://dev.azure.com/contoso/Shop/pr/1', 'https://board.example/']);
  });
  it('the newer settings go into the backup and come back when asked, the invalid ones left as they are', async () => {
    await localArea.set({ prefs: { searchPages: false, searchLimit: 24, autoArchive: 14, noDuplicates: true, pageKeys: false, showSiteTags: false } });
    const { files } = await backup.makeBackup({ version: '9.9.9' });
    const data = backup.readBackup(asFiles(files));
    freshProfile();
    await backup.restoreBackup({ ...data, settings: { ...data.settings, autoSleep: 7 } }, { settings: true });
    expect(await store.getPreferences()).toMatchObject({ searchPages: false, searchLimit: 24, autoArchive: 14, noDuplicates: true, pageKeys: false, showSiteTags: false, autoSleep: 0 });
  });
  it('highlights on pages: in the backup by page; a restore adds them, once, and gives one there the backup’s colour and note', async () => {
    const { addHighlight, editHighlight, getHighlights } = await import('../../utils/highlights.js');
    const kept = await addHighlight('https://read.example/post', 'Post', { exact: 'worth keeping', prefix: 'is ', suffix: '.', start: 3, end: 16, color: 'green', note: 'quote it' });
    const { files, counts } = await backup.makeBackup({ version: '9.9.9' });
    expect(counts.highlights).toBe(1);
    const data = backup.readBackup(asFiles(files));
    expect(data.highlights).toEqual([{ url: 'https://read.example/post', title: 'Post', items: [kept] }]);
    freshProfile();
    expect((await backup.restoreBackup(data)).highlights).toEqual({ added: 1, updated: 0, skipped: 0 });
    expect(Object.values(await getHighlights())).toEqual([{ url: 'https://read.example/post', title: 'Post', t: expect.any(Number), items: [kept] }]);
    expect((await backup.restoreBackup(data)).highlights).toEqual({ added: 0, updated: 0, skipped: 1 });
    await editHighlight('https://read.example/post', kept.id, { color: 'pink' });
    expect((await backup.restoreBackup(data)).highlights).toEqual({ added: 0, updated: 1, skipped: 0 });
    expect(Object.values(await getHighlights())[0].items[0].color).toBe('green');
  });
  it('sticky notes on pages: in the backup by page; a restore adds them, once, and gives one there the backup’s text and place', async () => {
    const { addStickyNote, editStickyNote, getStickyNotes } = await import('../../utils/sticky-notes.js');
    const kept = await addStickyNote('https://read.example/post', 'Post', { text: 'ask about the footer', color: 'blue', x: 40, y: 900, viewportWidth: 1280 });
    const { files, counts } = await backup.makeBackup({ version: '9.9.9' });
    expect(counts.stickyNotes).toBe(1);
    const data = backup.readBackup(asFiles(files));
    expect(data['sticky-notes']).toEqual([{ url: 'https://read.example/post', title: 'Post', items: [kept] }]);
    freshProfile();
    expect((await backup.restoreBackup(data)).stickyNotes).toEqual({ added: 1, updated: 0, skipped: 0 });
    expect(Object.values(await getStickyNotes())[0].items).toEqual([kept]);
    expect((await backup.restoreBackup(data)).stickyNotes).toEqual({ added: 0, updated: 0, skipped: 1 });
    await editStickyNote('https://read.example/post', kept.id, { text: 'changed', y: 20 });
    expect((await backup.restoreBackup(data)).stickyNotes).toEqual({ added: 0, updated: 1, skipped: 0 });
    expect(Object.values(await getStickyNotes())[0].items[0]).toMatchObject({ text: 'ask about the footer', y: 900 });
  });

  it('drawings on pages: in the backup by page, with their images; a restore adds them, once', async () => {
    const { saveDrawing, getDrawing } = await import('../../utils/drawings.js');
    const PNG = 'data:image/png;base64,iVBORw0KGgo=';
    await saveDrawing('https://read.example/post', 'Post', { put: [{ id: 'rect0001', kind: 'rect', x: 4, y: 900, width: 50, height: 30 }, { id: 'image001', kind: 'image', x: 0, y: 0, width: 10, height: 10, image: 'picture01', z: 1 }], images: { picture01: PNG } });
    const { files, counts } = await backup.makeBackup({ version: '9.9.9' });
    expect(counts.drawings).toBe(2);
    const data = backup.readBackup(asFiles(files));
    expect(data.drawings).toEqual([expect.objectContaining({ url: 'https://read.example/post', title: 'Post', images: { picture01: PNG } })]);
    freshProfile();
    expect((await backup.restoreBackup(data)).drawings).toEqual({ added: 2, updated: 0, skipped: 0 });
    expect((await getDrawing('https://read.example/post')).items.map((item) => [item.id, item.y])).toEqual([['rect0001', 900], ['image001', 0]]);
    expect((await backup.restoreBackup(data)).drawings).toEqual({ added: 0, updated: 0, skipped: 2 });
  });

  it('a backup has the snippets (without this computer’s ids); a restore adds those whose name and text aren’t here, once, and the pages learn their abbreviations', async () => {
    const ADDRESS = { id: 'addr1', name: 'Address', abbreviation: ';addr', body: '1 Main St', folder: 'Me', uses: 3, used: NOW, t: NOW };
    await localArea.set({ snippets: { list: [ADDRESS], seeded: true, settings: { expand: true, trigger: 'instant', sitesOff: [] } } });
    const { files, counts } = await backup.makeBackup({ version: '9.9.9' });
    expect(counts.snippets).toBe(1);
    const data = backup.readBackup(asFiles(files));
    expect(data.snippets).toEqual([{ name: 'Address', abbreviation: ';addr', body: '1 Main St', folder: 'Me', uses: 3, used: NOW }]);
    freshProfile();
    expect((await backup.restoreBackup(data)).snippets).toEqual({ added: 1, updated: 0, skipped: 0 });
    const stored = await localArea.get(['snippets', 'snippetKeys']);
    expect(stored.snippets.list).toEqual([{ ...ADDRESS, id: expect.any(String), t: expect.any(Number) }]);
    expect(stored.snippetKeys.abbreviations).toEqual([';addr']);
    expect((await backup.restoreBackup(data)).snippets).toEqual({ added: 0, updated: 0, skipped: 1 });
  });

  it('a backup has the Form filler’s sets (without this computer’s ids); a restore adds those not here, once', async () => {
    const { addFormSet, getFormSets } = await import('../../utils/form-sets.js');
    await addFormSet('https://shop.example/checkout', { name: 'Valid checkout', digit: 3, passwords: true, fields: [{ name: 'email', type: 'email', value: 'ada@example.org' }, { name: 'password', type: 'password', value: 'S3cret!' }] }, NOW);
    const { files, counts } = await backup.makeBackup({ version: '9.9.9' });
    expect(counts.formSets).toBe(1);
    const data = backup.readBackup(asFiles(files));
    expect(data['form-sets']).toEqual([{ name: 'Valid checkout', origin: 'https://shop.example', path: '/checkout', digit: 3, passwords: true, created: NOW, updated: NOW,
      fields: [{ name: 'email', id: '', autocomplete: '', label: '', type: 'email', value: 'ada@example.org' }, { name: 'password', id: '', autocomplete: '', label: '', type: 'password', value: 'S3cret!' }] }]);
    freshProfile();
    expect((await backup.restoreBackup(data)).formSets).toEqual({ added: 1, updated: 0, skipped: 0 });
    expect((await getFormSets()).sets).toEqual([{ ...data['form-sets'][0], id: expect.any(String) }]);
    expect((await backup.restoreBackup(data)).formSets).toEqual({ added: 0, updated: 0, skipped: 1 });
  });
});

describe('schema 2: the kinds added, the preview, choosing kinds, replacing', () => {
  // A backup made by 6.12 (no schema; a workspace's pages as addresses), as its zip held it.
  const OLD_BACKUP = [
    { name: 'backup/info.json', data: JSON.stringify({ app: 'Windowful tabs', version: '6.12.0', made: '2026-01-05T10:00:00.000Z' }) },
    { name: 'backup/notes.json', data: JSON.stringify([{ url: 'https://a.example/', note: 'old', t: NOW }]) },
    { name: 'backup/stars.json', data: JSON.stringify([{ url: 'https://b.example/', title: 'B', t: NOW }]) },
    { name: 'backup/bookmarks.json', data: JSON.stringify([{ type: 'bookmarks-bar', title: 'Bookmarks bar', children: [{ title: 'Docs', url: 'https://docs.example/' }, { title: 'Work', children: [{ title: 'Wiki', url: 'https://wiki.example/' }] }] }]) },
    { name: 'backup/workspaces.json', data: JSON.stringify([{ name: 'Shop', color: 'green', key: 1, sites: [], groups: [], pinned: false, pages: ['https://shop.example/', 'https://board.example/'] }]) },
    { name: 'backup/settings.json', data: JSON.stringify({ theme: 'dark' }) },
  ];

  it('an older backup (no schema) is read as schema 1 and brought up to date: its workspaces’ pages become tabs', () => {
    const data = backup.readBackup(asFiles(OLD_BACKUP));
    expect(backup.schemaOf(data)).toBe(1);
    const migrated = backup.migrateBackup(data);
    expect(migrated.info).toMatchObject({ version: '6.12.0', schema: backup.BACKUP_SCHEMA });
    expect(migrated.workspaces[0].tabs).toEqual([{ url: 'https://shop.example/', title: '', pinned: false }, { url: 'https://board.example/', title: '', pinned: false }]);
    expect(migrated.workspaces[0].pages).toBe(undefined);
    expect(data.workspaces[0].pages).toHaveLength(2); // (the backup read is left as it was)
    expect(backup.migrateBackup(migrated)).toEqual(migrated);
  });

  it('the preview: how many of each kind (bookmarks and items on pages counted one by one), the settings, when and by what it was made', () => {
    const data = backup.readBackup(asFiles(OLD_BACKUP));
    const preview = backup.backupPreview({ ...data, highlights: [{ url: 'https://r/', items: [{}, {}] }, { url: 'https://s/', items: [{}] }], drawings: 'broken' });
    expect(Object.keys(preview.counts)).toEqual([...backup.RESTORE_KINDS]);
    expect(preview.counts).toMatchObject({ bookmarks: 2, notes: 1, stars: 1, workspaces: 1, highlights: 3, drawings: 0, environments: 0 });
    expect(preview).toMatchObject({ settings: true, made: '2026-01-05T10:00:00.000Z', version: '6.12.0', schema: 1, newer: false });
    expect(backup.backupPreview({ info: { schema: backup.BACKUP_SCHEMA + 1 } })).toMatchObject({ newer: true, settings: false, made: '', version: '' });
    expect(backup.backupPreview(null).counts.notes).toBe(0);
  });

  it('an older backup restores as it always did', async () => {
    const data = backup.readBackup(asFiles(OLD_BACKUP));
    freshProfile();
    const result = await backup.restoreBackup(data, { settings: true });
    expect(result).toMatchObject({ notes: { added: 1, updated: 0, skipped: 0 }, stars: { added: 1, updated: 0, skipped: 0 }, workspaces: { added: 1, updated: 0, skipped: 0 }, bookmarks: { added: 2, updated: 0, skipped: 0 }, settings: true, replaced: [] });
    expect(allMarks()).toEqual(['Bookmarks bar > Docs https://docs.example/', 'Bookmarks bar > Work > Wiki https://wiki.example/']);
    const { getWorkspaces } = await import('../../utils/workspaces.js');
    expect((await getWorkspaces()).list[0].tabs.map((x) => x.url)).toEqual(['https://shop.example/', 'https://board.example/']);
    expect((await store.getPreferences()).theme).toBe('dark');
  });

  it('the kinds added: environments, watched pages, download rules and planned downloads go round, once; a planned one comes back turned off', async () => {
    await localArea.set({
      environments: [{ id: 'e1', name: 'Shop', bases: [{ id: 'b1', label: 'Live', url: 'https://shop.example' }, { id: 'b2', label: 'Test', url: 'https://test.shop.example' }] }],
      downloadRules: { rules: [{ id: 'r1', enabled: true, when: 'type', value: 'pdf', folder: 'Papers', rename: '', conflict: 'uniquify' }] },
      downloadPlan: { entries: [{ id: 'p1', url: 'https://files.example/big.iso', filename: 'big.iso', repeat: 'daily', time: '03:00', enabled: true, runs: 4, created: NOW }] },
      downloadSettings: { folder: 'Saved', retries: 3 },
    });
    const { updateWatches, makeWatch, getWatches } = await import('../../utils/watch-store.js');
    await updateWatches(() => [makeWatch({ id: 'w1', url: 'https://price.example/item', selector: '#price', name: 'Price', interval: 60 }, NOW)]);
    const { files, counts } = await backup.makeBackup({ version: '9.9.9' });
    expect(counts).toMatchObject({ environments: 1, watches: 1, downloadRules: 1, downloadPlan: 1 });
    const data = backup.readBackup(asFiles(files));
    expect(data.environments).toEqual([{ name: 'Shop', bases: [{ label: 'Live', url: 'https://shop.example' }, { label: 'Test', url: 'https://test.shop.example' }] }]);
    expect(data['download-rules']).toEqual([{ enabled: true, when: 'type', value: 'pdf', folder: 'Papers', rename: '', conflict: 'uniquify' }]);
    expect(data.watches[0]).not.toHaveProperty('id');
    freshProfile();
    const result = await backup.restoreBackup(data, { settings: true });
    expect(result).toMatchObject({ environments: { added: 1 }, watches: { added: 1 }, downloadRules: { added: 1 }, downloadPlan: { added: 1, turnedOff: 1 } });
    const stored = await localArea.get(['environments', 'downloadRules', 'downloadPlan', 'downloadSettings']);
    expect(stored.environments[0].bases.map((base) => base.url)).toEqual(['https://shop.example', 'https://test.shop.example']);
    expect(stored.downloadRules.rules.map((rule) => [rule.value, rule.folder])).toEqual([['pdf', 'Papers']]);
    expect(stored.downloadPlan.entries).toEqual([expect.objectContaining({ url: 'https://files.example/big.iso', repeat: 'daily', time: '03:00', enabled: false, runs: 0 })]);
    expect(stored.downloadSettings).toMatchObject({ folder: 'Saved', retries: 3 });
    expect((await getWatches()).map((watch) => [watch.url, watch.selector, watch.name])).toEqual([['https://price.example/item', '#price', 'Price']]);
    const again = await backup.restoreBackup(data);
    expect(again).toMatchObject({ environments: { added: 0, skipped: 1 }, watches: { added: 0, skipped: 1 }, downloadRules: { added: 0, skipped: 1 }, downloadPlan: { added: 0, skipped: 1 } });
  });

  it('elements kept hidden go round (without their ids), once; replaced, those here go; a backup made before them restores the rest', async () => {
    const { updateHiddenElements, getHiddenElements } = await import('../../utils/hidden-elements.js');
    const rule = { scope: 'site', target: 'https://news.example', selector: '#cookie-banner', label: { tag: 'div', text: 'We use cookies' }, enabled: true, created: NOW };
    await updateHiddenElements((data) => { data.rules = [{ id: 'kept1', ...rule }, { id: 'kept2', ...rule, scope: 'page', target: 'https://news.example/story', selector: '.ad', enabled: false }]; });
    const { files, counts } = await backup.makeBackup({ version: '9.9.9' });
    expect(counts.hiddenElements).toBe(2);
    const data = backup.readBackup(asFiles(files));
    expect(data['hidden-elements'][0]).toEqual(rule);
    expect(backup.backupPreview(data).counts['hidden-elements']).toBe(2);
    freshProfile();
    expect((await backup.restoreBackup(data)).hiddenElements).toEqual({ added: 2, updated: 0, skipped: 0 });
    expect((await getHiddenElements()).rules.map(({ id, ...kept }) => kept)).toEqual(data['hidden-elements']);
    expect((await backup.restoreBackup(data)).hiddenElements).toEqual({ added: 0, updated: 0, skipped: 2 });
    await updateHiddenElements((stored) => { stored.rules.push({ id: 'mine1', ...rule, selector: '.mine' }); });
    const replaced = await backup.restoreBackup({ 'hidden-elements': data['hidden-elements'].slice(0, 1) }, { kinds: { 'hidden-elements': 'replace' } });
    expect(replaced.replaced).toEqual(['hidden-elements']);
    expect((await getHiddenElements()).rules.map((kept) => kept.selector)).toEqual(['#cookie-banner']);
    // (an older backup has no hidden-elements.json: nothing to add, what is here stays)
    const old = await backup.restoreBackup(backup.readBackup(asFiles(OLD_BACKUP)), { kinds: { 'hidden-elements': 'replace' } });
    expect(old).toMatchObject({ hiddenElements: { added: 0, updated: 0, skipped: 0 }, notes: { added: 1 }, replaced: [] });
    expect(backup.backupPreview(backup.readBackup(asFiles(OLD_BACKUP))).counts['hidden-elements']).toBe(0);
    expect((await getHiddenElements()).rules).toHaveLength(1);
  });

  it('schema 3: automatic download rules go round (without ids or what they downloaded), once, turned off; an older backup restores without them', async () => {
    await localArea.set({
      autoRules: [{ id: 'auto1', name: 'Big pictures', enabled: true, host: '*.photos.example', path: '/albums/*', collect: ['images'], conditions: { minWidth: 1500 }, when: 'new', folder: 'Photos/{site}', created: NOW },
        { id: 'auto2', name: 'Papers', enabled: false, host: 'papers.example', collect: ['documents'], when: 'button', created: NOW }],
      autoRulesSeen: { auto1: { count: 3, last: NOW, urls: { 'https://photos.example/a.jpg': NOW } } },
    });
    const { files, counts } = await backup.makeBackup({ version: '9.9.9' });
    expect(counts.autoRules).toBe(2);
    const data = backup.readBackup(asFiles(files));
    expect(JSON.parse(files[0].data).schema).toBe(3);
    expect(data['auto-rules'][0]).toMatchObject({ name: 'Big pictures', enabled: true, host: '*.photos.example', path: '/albums/*', when: 'new', conditions: { minWidth: 1500 } });
    expect(data['auto-rules'][0]).not.toHaveProperty('id');
    expect(backup.backupPreview(data).counts['auto-rules']).toBe(2);
    freshProfile();
    expect((await backup.restoreBackup(data)).autoRules).toEqual({ added: 2, updated: 0, skipped: 0, turnedOff: 1 });
    const stored = (await localArea.get('autoRules')).autoRules;
    expect(stored.map((rule) => [rule.name, rule.enabled])).toEqual([['Big pictures', false], ['Papers', false]]);
    expect((await localArea.get('autoRulesSeen')).autoRulesSeen).toBe(undefined);
    expect((await backup.restoreBackup(data)).autoRules).toEqual({ added: 0, updated: 0, skipped: 2, turnedOff: 0 });
    const replaced = await backup.restoreBackup({ 'auto-rules': data['auto-rules'].slice(1) }, { kinds: { 'auto-rules': 'replace' } });
    expect(replaced.replaced).toEqual(['auto-rules']);
    expect((await localArea.get('autoRules')).autoRules.map((rule) => rule.name)).toEqual(['Papers']);
    // a schema 2 backup (6.56–6.60) has no auto-rules.json: it migrates to 3 and the rest restores, the rules here stay
    const old = backup.readBackup(asFiles([{ name: 'backup/info.json', data: JSON.stringify({ app: 'Windowful tabs', version: '6.60.0', schema: 2 }) }, ...OLD_BACKUP.slice(1)]));
    expect(backup.migrateBackup(old).info.schema).toBe(3);
    expect(await backup.restoreBackup(old, { kinds: { 'auto-rules': 'replace' } })).toMatchObject({ autoRules: { added: 0, skipped: 0 }, notes: { added: 1 }, replaced: [] });
    expect((await localArea.get('autoRules')).autoRules).toHaveLength(1);
  });

  it('a kind left out is not touched; a kind replaced: what is here goes, the backup’s takes its place; the rest is merged', async () => {
    await localArea.set({
      notes: { 'https://mine.example/': { u: 'https://mine.example/', n: 'mine', t: NOW } },
      stars: { 'https://mine.example/': { u: 'https://mine.example/', ti: 'Mine', t: NOW } },
    });
    const data = backup.readBackup(asFiles(OLD_BACKUP));
    const result = await backup.restoreBackup(data, { kinds: { notes: 'replace', stars: 'skip', bookmarks: 'replace' } });
    expect(result.replaced).toEqual(['notes']); // (bookmarks are only ever added to)
    const { notes, stars } = await localArea.get(['notes', 'stars']);
    expect(Object.keys(notes)).toEqual(['https://a.example/']);
    expect(Object.keys(stars)).toEqual(['https://mine.example/']);
    expect(allMarks()).toHaveLength(2);
    expect((await backup.restoreBackup({ notes: [] }, { kinds: { notes: 'replace' } })).replaced).toEqual(['notes']);
    expect((await localArea.get('notes')).notes).toBe(undefined);
    expect((await backup.restoreBackup({}, { kinds: { stars: 'replace' } })).replaced).toEqual([]); // nothing in the backup to replace them with
    expect(Object.keys((await localArea.get('stars')).stars)).toEqual(['https://mine.example/']);
  });

  it('a restore that fails half-way (the storage full) puts a replaced kind back as it was, drawings and their pictures too', async () => {
    const { saveDrawing, getDrawing } = await import('../../utils/drawings.js');
    const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    await saveDrawing('https://mine.example/page', 'Mine', { put: [{ id: 'image001', kind: 'image', x: 0, y: 0, width: 10, height: 10, image: 'picture01' }], images: { picture01: PNG } });
    const drawingKeys = async () => Object.fromEntries(Object.entries(await localArea.get(null)).filter(([key]) => key === 'drawings' || /^dw[it]?:/.test(key)));
    const before = await drawingKeys();
    expect(Object.keys(before)).toHaveLength(4);
    const incoming = [{ url: 'https://new.example/page', title: 'New', items: [{ id: 'rect0001', kind: 'rect', x: 1, y: 2, width: 3, height: 4 }], images: {} }];
    const realSet = localArea.set;
    const full = vi.spyOn(localArea, 'set').mockImplementation(async (items) => {
      if (Object.keys(items).some((key) => key.startsWith('dw:') && key.includes('new.example'))) throw new Error('QUOTA_BYTES quota exceeded');
      return realSet(items);
    });
    await expect(backup.restoreBackup({ drawings: incoming }, { kinds: { drawings: 'replace' } })).rejects.toThrow('QUOTA_BYTES');
    full.mockRestore();
    expect(await drawingKeys()).toEqual(before);
    const kept = await getDrawing('https://mine.example/page');
    expect(kept.images).toEqual({ picture01: PNG });
  });

  it('pictures on drawings go round through the zip unchanged, and replace what was drawn here', async () => {
    const { saveDrawing, getDrawing, getDrawingIndex } = await import('../../utils/drawings.js');
    const WEBP = 'data:image/webp;base64,UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==';
    await saveDrawing('https://read.example/post', 'Post', { put: [{ id: 'image001', kind: 'image', x: 5, y: 6, width: 10, height: 10, image: 'picture01' }], images: { picture01: WEBP } });
    const { files } = await backup.makeBackup({ version: '9.9.9' });
    const zipped = await backup.unzipFiles(backup.zipFiles(files));
    freshProfile();
    await saveDrawing('https://here.example/', 'Here', { put: [{ id: 'rect0001', kind: 'rect', x: 1, y: 2, width: 3, height: 4 }] });
    await chrome.storage.local.set({ 'dwp:here0001': WEBP }); // (a picture in small, of the drawings replaced)
    const result = await backup.restoreBackup(backup.readBackup(zipped), { kinds: { drawings: 'replace' } });
    expect(result).toMatchObject({ drawings: { added: 1 }, replaced: ['drawings'] });
    expect(await chrome.storage.local.get('dwp:here0001')).toEqual({});
    expect(Object.values(await getDrawingIndex()).map((entry) => entry.url)).toEqual(['https://read.example/post']);
    const restored = await getDrawing('https://read.example/post');
    expect(restored.items.map((item) => [item.id, item.image])).toEqual([['image001', 'picture01']]);
    expect(restored.images).toEqual({ picture01: WEBP });
  });
});
