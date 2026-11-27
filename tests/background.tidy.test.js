// background.js: tabs that change in the background, the automatic tidying (sleep, archive), switching to a tab that is
// open already instead of opening a page twice, related tabs, and the search's learning.
import { describe, it, expect } from 'vitest';
import { MESSAGE, KEY, LIMITS, TIDY_ALARM, pageTextKey } from '../utils/constants.js';
import { environment, flush, freshWorker, seed, fromSwitcherPage, send } from './helpers/background.js';
import { getChanged } from '../utils/store.js';
import { getChoices } from '../utils/choices.js';
import { getArchived } from '../utils/archive.js';

freshWorker();
const background = () => environment.background;
const DAY = 864e5;
const setPreferences = async (preferences) => { await chrome.storage.local.set({ [KEY.PREFERENCES]: preferences }); await flush(10); };

describe('tabs that change in the background', () => {
  it('a tab not looked at whose title or icon changes once its page has settled is marked, until it is looked at', async () => {
    const { tab, w: window } = seed();
    const other = chrome._addTab({ windowId: window.id, url: 'https://ci.example/build/9', title: 'Running', active: false, status: 'complete' });
    background().loadedAt.set(other.id, Date.now() - LIMITS.CHANGED_SETTLE_MILLISECONDS - 1);
    chrome.tabs.onUpdated._emit(other.id, { title: 'Succeeded' }, { ...other, title: 'Succeeded' });
    await flush(10);
    expect(Object.keys(await getChanged())).toEqual([String(other.id)]);
    chrome.tabs.onActivated._emit({ tabId: other.id, windowId: window.id });
    await flush(10);
    expect(await getChanged()).toEqual({});
    expect(tab).toBeTruthy();
  });

  it('not the tab being looked at, not a page settling right after it loaded, not when Settings turns it off', async () => {
    const { tab, w: window } = seed();
    const other = chrome._addTab({ windowId: window.id, url: 'https://chat.example/', title: 'Chat', active: false, status: 'complete' });
    chrome.tabs.onUpdated._emit(tab.id, { title: 'x' }, { ...tab, active: true, status: 'complete' });
    chrome.tabs.onUpdated._emit(other.id, { status: 'complete' }, other);
    chrome.tabs.onUpdated._emit(other.id, { title: '(1) Chat' }, other); // (just loaded: settling)
    await flush(10);
    expect(await getChanged()).toEqual({});
    await setPreferences({ markUpdated: false });
    background().loadedAt.set(other.id, 0);
    chrome.tabs.onUpdated._emit(other.id, { title: '(2) Chat' }, other);
    await flush(10);
    expect(await getChanged()).toEqual({});
  });
});

describe('tidying: tabs not used for a while', () => {
  it('an alarm runs while either setting is on, and goes when both are off', async () => {
    await setPreferences({ autoSleep: 60 });
    expect(await chrome.alarms.get(TIDY_ALARM)).toBeTruthy();
    await setPreferences({ autoSleep: 0, autoArchive: 0 });
    expect(await chrome.alarms.get(TIDY_ALARM)).toBeUndefined();
  });

  it('archives the old ones (not pinned, playing, grouped, starred or noted), puts the others to sleep, and leaves a note for the switcher', async () => {
    const { w: window } = seed();
    const old = Date.now() - 10 * DAY;
    const make = (title, more = {}) => chrome._addTab({ windowId: window.id, url: 'https://' + title + '.example/', title, active: false, lastAccessed: old, ...more });
    const plain = make('plain'), pinned = make('pinned', { pinned: true }), playing = make('playing', { audible: true }), grouped = make('grouped', { groupId: 7 }), starred = make('starred'), recent = make('recent', { lastAccessed: Date.now() - 2 * 3600e3 });
    await chrome.storage.local.set({ stars: { 'https://starred.example/': { u: 'https://starred.example/', ti: 'starred', t: 1 } } });
    await setPreferences({ autoArchive: 7, autoSleep: 60 });
    await background().tidyTabs();
    const open = (await chrome.tabs.query({})).map((x) => x.id);
    expect(open).not.toContain(plain.id);
    expect(open).toEqual(expect.arrayContaining([pinned.id, playing.id, grouped.id, starred.id, recent.id]));
    expect((await getArchived()).map((x) => x.url)).toEqual(['https://plain.example/']);
    expect(chrome.tabs.discard).toHaveBeenCalledWith(grouped.id); // (kept out of the archive, it sleeps)
    expect(chrome.tabs.discard).toHaveBeenCalledWith(recent.id);
    expect(chrome.tabs.discard).not.toHaveBeenCalledWith(pinned.id);
    expect(chrome.storage.session._data.get(KEY.TIDIED)).toMatchObject({ count: 1, days: 7 });
  });
});

describe('a page open twice', () => {
  const openLink = async (url, more = {}) => {
    const tab = await chrome.tabs.create({ url: 'about:blank', active: true, ...more });
    chrome.tabs.onUpdated._emit(tab.id, { url }, { ...tab, url });
    await flush(20);
    return tab;
  };
  it('with Settings on, a new tab whose page is open already gives way to that tab', async () => {
    const { tab } = seed('https://dev.azure.com/contoso/Shop/_workitems/edit/88');
    await chrome.storage.session.set({ [KEY.BOOT_AT]: Date.now() - 60000 });
    await setPreferences({ noDuplicates: true });
    chrome.tabs.update.mockClear();
    const fresh = await openLink('https://dev.azure.com/contoso/Shop/_workitems/edit/88/');
    expect(chrome.tabs.update).toHaveBeenCalledWith(tab.id, { active: true });
    expect((await chrome.tabs.query({})).map((x) => x.id)).not.toContain(fresh.id);
    // Another "#…" is another page (a mail in Gmail, a hash-routed view); a tab opened behind leaves you where you are.
    const section = await openLink('https://dev.azure.com/contoso/Shop/_workitems/edit/88#comments');
    const behind = await openLink('https://dev.azure.com/contoso/Shop/_workitems/edit/88', { active: false });
    expect((await chrome.tabs.query({})).map((x) => x.id)).toEqual(expect.arrayContaining([section.id, behind.id]));
  });
  it('not a copy made on purpose (Duplicate), not right after the browser started, not with Settings off', async () => {
    const { tab } = seed('https://a.example/page');
    await setPreferences({ noDuplicates: true });
    await chrome.storage.session.set({ [KEY.BOOT_AT]: Date.now() });
    const early = await openLink('https://a.example/page');
    await chrome.storage.session.set({ [KEY.BOOT_AT]: Date.now() - 60000 });
    const copy = await openLink('https://a.example/page', { openerTabId: tab.id });
    await setPreferences({ noDuplicates: false });
    const later = await openLink('https://a.example/page');
    expect((await chrome.tabs.query({})).map((x) => x.id)).toEqual(expect.arrayContaining([tab.id, early.id, copy.id, later.id]));
  });
});

describe('related tabs, from the pages’ text', () => {
  it('the tabs whose pull request or work item this page names, and those whose text names this one’s', async () => {
    const { tab: pr, w: window } = seed('https://dev.azure.com/contoso/Shop/_git/web/pullrequest/42');
    const item = chrome._addTab({ windowId: window.id, url: 'https://dev.azure.com/contoso/Shop/_workitems/edit/88', active: false });
    const notes = chrome._addTab({ windowId: window.id, url: 'https://notes.example/', active: false });
    const unrelated = chrome._addTab({ windowId: window.id, url: 'https://dev.azure.com/contoso/Shop/_workitems/edit/99', active: false });
    await chrome.storage.session.set({
      [pageTextKey(pr.id)]: { u: pr.url, x: 'Fixes AB#88 and the login form', t: 1 },
      [pageTextKey(notes.id)]: { u: notes.url, x: 'Review pull request 42 today', t: 1 },
    });
    const sent = send({ type: MESSAGE.RELATED, tabId: pr.id }, fromSwitcherPage());
    await flush(20);
    expect(sent.respond).toHaveBeenCalledWith({ related: [{ tabId: item.id, why: 'named' }, { tabId: notes.id, why: 'names' }] });
    expect(unrelated).toBeTruthy();
  });
});

describe('the search learns', () => {
  it('a choice from the switcher is kept; from a page it is not', async () => {
    const { tab } = seed();
    send({ type: MESSAGE.CHOICE, typed: 'pipe', key: 'https://ci.example/' }, fromSwitcherPage());
    send({ type: MESSAGE.CHOICE, typed: 'evil', key: 'https://evil.example/' }, { id: chrome.runtime.id, url: tab.url, tab, frameId: 0 });
    await flush(20);
    const choices = await getChoices();
    expect(Object.keys(choices)).toEqual(['pipe']);
  });
});

describe('the audit’s cases', () => {
  it('time away (the computer asleep, the browser closed) is not time a tab went unused', async () => {
    const { w: window } = seed();
    const now = Date.now();
    const old = chrome._addTab({ windowId: window.id, url: 'https://old.example/', title: 'Old', active: false, lastAccessed: now - 10 * DAY });
    await chrome.storage.local.set({ [KEY.TIDY_CLOCK]: { last: now - 9.9 * DAY, away: [] } }); // (the last run: just before going away)
    await setPreferences({ autoArchive: 7 });
    await background().tidyTabs(now);
    expect((await chrome.tabs.query({})).map((x) => x.id)).toContain(old.id); // (used 0.1 day before going away)
    expect(chrome.storage.local._data.get(KEY.TIDY_CLOCK).away).toHaveLength(1);
  });
  it('another page in a tab forgets the text the one before showed; the same page with other details keeps it', async () => {
    const { tab } = seed('https://dev.azure.com/contoso/Shop/_git/web/pullrequest/42');
    await background().keepPageText(tab.id, tab.url, 'retry policy');
    chrome.tabs.onUpdated._emit(tab.id, { url: tab.url + '?_a=files' }, { ...tab, url: tab.url + '?_a=files' });
    await flush(10);
    expect(background().pageTexts.has(tab.id)).toBe(true);
    chrome.tabs.onUpdated._emit(tab.id, { url: 'https://dev.azure.com/contoso/Shop/_build' }, { ...tab, url: 'https://dev.azure.com/contoso/Shop/_build' });
    await flush(10);
    expect(background().pageTexts.has(tab.id)).toBe(false);
  });
});
