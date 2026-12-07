// background.js, sticky notes: sticky-notes.js goes only into pages that have notes (as they finish loading) or where one
// is being added (the page tool); what a page asks changes its own page's notes only.
import { describe, it, expect, vi } from 'vitest';
import { MESSAGE } from '../utils/constants.js';
import { addStickyNote, getStickyNotes, stickyKey } from '../utils/sticky-notes.js';
import { environment, flush, freshWorker, seed, send, fromPage, fromSwitcherPage } from './helpers/background.js';

freshWorker();
const settle = async () => { await vi.advanceTimersByTimeAsync(50); await flush(20); };
const injected = () => chrome.scripting.executeScript.mock.calls.map(([details]) => details.files ? details.files.at(-1) : details.func.name).filter((name) => /sticky|pageAnchors/i.test(name));
const complete = async (tab, url = tab.url) => {
  Object.assign(chrome._data.tabs.find((x) => x.id === tab.id), { url, status: 'complete' });
  chrome.tabs.onUpdated._emit(tab.id, { status: 'complete' }, { ...tab, url, status: 'complete' });
  await settle();
};
const ask = async (message, sender) => { const { respond } = send({ type: MESSAGE.STICKY_NOTES, ...message }, sender); await settle(); return respond.mock.calls[0] && respond.mock.calls[0][0]; };

describe('shown where there are some', () => {
  it('a page that finishes loading gets the notes only when it has some; once there, they are told to draw again', async () => {
    const { tab } = seed('https://plain.example/');
    await complete(tab);
    expect(injected()).toEqual([]);
    await addStickyNote('https://noted.example/page', 'Noted', { text: 'hi' });
    await complete(tab, 'https://noted.example/page#part');
    expect(injected()).toEqual(['pageAnchors', 'stickyPlacement', 'sticky-notes.js']);
    chrome.tabs.sendMessage.mockResolvedValueOnce(true);
    await complete(tab);
    expect(chrome.tabs.sendMessage).toHaveBeenLastCalledWith(tab.id, { type: MESSAGE.STICKY_NOTES, action: 'refresh' }, { frameId: 0 });
    expect(injected()).toHaveLength(3);
  });

  it('the page tool adds a note: put in first when the page has none; a private tab or a page it can’t run in says so', async () => {
    const { tab } = seed('https://plain.example/');
    const say = vi.fn();
    chrome.tabs.sendMessage.mockResolvedValue(true);
    await environment.background.stickyNotesInPage(structuredClone(tab), say, { action: 'add', from: 'menu' });
    expect(injected()).toEqual(['pageAnchors', 'stickyPlacement', 'sticky-notes.js']);
    expect(chrome.tabs.sendMessage).toHaveBeenLastCalledWith(tab.id, { type: MESSAGE.STICKY_NOTES, action: 'add', from: 'menu' }, { frameId: 0 });
    expect(say).not.toHaveBeenCalled();
    await environment.background.stickyNotesInPage({ ...structuredClone(tab), incognito: true }, say, { action: 'add' });
    expect(say).toHaveBeenLastCalledWith('Sticky notes aren’t kept in private windows');
    const { tab: own } = seed(environment.background.SWITCHER_URL);
    await environment.background.stickyNotesInPage(structuredClone(own), say, { action: 'add' });
    expect(say).toHaveBeenLastCalledWith('Page tools can’t run on this page');
  });

  it('the hide page tool tells the page to put its notes away or show them; a page with its notes put away isn’t given them as it loads', async () => {
    const { tab } = seed('https://noted.example/page');
    chrome.tabs.sendMessage.mockResolvedValue(true);
    await environment.background.pageTool(structuredClone(tab), 'sticky-notes-hide', vi.fn());
    expect(chrome.tabs.sendMessage).toHaveBeenLastCalledWith(tab.id, { type: MESSAGE.STICKY_NOTES, action: 'toggle' }, { frameId: 0 });
    chrome.tabs.sendMessage.mockReset();
    chrome.scripting.executeScript.mockClear();
    environment.background.stuckTabs.clear();
    await addStickyNote(tab.url, 'Noted', { text: 'hi' });
    expect(await ask({ action: 'hide', hidden: true }, fromPage(tab))).toEqual({ hidden: true });
    expect(await ask({ action: 'state' }, fromPage(tab))).toMatchObject({ hidden: true, items: [{ text: 'hi' }] });
    await complete(tab);
    expect(injected()).toEqual([]);
    expect(await ask({ action: 'hide', hidden: false }, fromPage(tab))).toEqual({ hidden: false });
    await complete(tab);
    expect(injected()).toEqual(['pageAnchors', 'stickyPlacement', 'sticky-notes.js']);
  });

  it('the switcher goes to a note: its page’s tab shown and told to go there, else a new tab asks for it as it loads', async () => {
    const { tab } = seed('https://page.example/a');
    chrome.tabs.sendMessage.mockResolvedValue(true);
    environment.background.stuckTabs.add(tab.id);
    expect(await ask({ action: 'open', url: 'https://page.example/a#x', id: 'abcdef01' }, fromSwitcherPage())).toEqual({ ok: true });
    expect(chrome.tabs.update).toHaveBeenCalledWith(tab.id, { active: true });
    expect(chrome.tabs.sendMessage).toHaveBeenLastCalledWith(tab.id, { type: MESSAGE.STICKY_NOTES, action: 'reveal', id: 'abcdef01' }, { frameId: 0 });
    expect(await ask({ action: 'open', url: 'https://elsewhere.example/b', id: 'note0002' }, fromSwitcherPage())).toEqual({ ok: true });
    const { id } = await chrome.tabs.create.mock.results.at(-1).value;
    const opened = fromPage({ ...structuredClone(tab), id, url: 'https://elsewhere.example/b' });
    expect(await ask({ action: 'state' }, opened)).toMatchObject({ focus: 'note0002' });
    expect(await ask({ action: 'state' }, opened)).not.toHaveProperty('focus');
    expect(await ask({ action: 'open', url: 'javascript:alert(1)', id: 'x' }, fromSwitcherPage())).toEqual({ ok: false });
  });
});

describe('what a page asks', () => {
  it('state, add, update, remove, restore: about its own page only', async () => {
    const { tab } = seed('https://page.example/a');
    const added = await ask({ action: 'add', title: 'A', item: { id: 'abcdef01', text: 'check this', color: 'pink', x: 30, y: 40 } }, fromPage(tab));
    expect(added.item).toMatchObject({ id: 'abcdef01', text: 'check this', color: 'pink', x: 30, y: 40 });
    expect(Object.keys(await getStickyNotes())).toEqual([stickyKey(tab.url)]);
    const state = await ask({ action: 'state' }, fromPage(tab));
    expect(state).toMatchObject({ items: [{ id: 'abcdef01' }] });
    expect(state.texts).toMatchObject({ placeholder: 'Write a note…', undo: 'Undo', full: expect.stringContaining('50') });
    expect(Object.keys(state.texts.colors)).toEqual(['yellow', 'pink', 'blue', 'green', 'purple', 'orange', 'grey']);
    expect((await ask({ action: 'update', id: 'abcdef01', change: { text: 'done', url: 'https://other.example/' } }, fromPage(tab))).item.text).toBe('done');
    const { removed } = await ask({ action: 'remove', ids: ['abcdef01'] }, fromPage(tab));
    expect(await getStickyNotes()).toEqual({});
    expect((await ask({ action: 'restore', items: removed }, fromPage(tab))).count).toBe(1);
    expect(Object.values(await getStickyNotes())[0].items[0]).toMatchObject({ id: 'abcdef01', text: 'done' });
  });

  it('no answer for a frame, a private tab or a page that isn’t one', async () => {
    const { tab } = seed('https://page.example/a');
    expect(send({ type: MESSAGE.STICKY_NOTES, action: 'state' }, { ...fromPage(tab), frameId: 2 }).result).toBeUndefined();
    expect(send({ type: MESSAGE.STICKY_NOTES, action: 'state' }, fromPage({ ...tab, incognito: true })).result).toBeUndefined();
    expect(send({ type: MESSAGE.STICKY_NOTES, action: 'state' }, { ...fromPage(tab), url: 'https://evil.example/', id: 'another-extension' }).result).toBeUndefined();
  });

  it('a page full of notes says so; the same page open in another tab is given the notes too', async () => {
    const { tab } = seed('https://page.example/a');
    const { tab: twin } = seed('https://page.example/a#elsewhere');
    expect((await ask({ action: 'add', title: 'A', item: { text: 'one' } }, fromPage(tab))).item).toBeTruthy();
    expect(injected()).toEqual(['pageAnchors', 'stickyPlacement', 'sticky-notes.js']);
    expect(chrome.scripting.executeScript).toHaveBeenCalledWith(expect.objectContaining({ target: { tabId: twin.id, frameIds: [0] } }));
    for (let i = 1; i < 50; i++) await addStickyNote(tab.url, 'A', { text: String(i) });
    expect(await ask({ action: 'add', title: 'A', item: { text: 'too many' } }, fromPage(tab))).toEqual({ full: true });
  });
});
