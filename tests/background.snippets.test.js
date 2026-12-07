// background.js: text snippets. The right-click menus (insert one in a field, the picker, save a selection as one, the
// toolbar button's Snippets), the "Insert a snippet" shortcut, an abbreviation typed in a page, and a snippet chosen in
// the switcher's palette (put in the field under it once it closes).
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MESSAGE, KEY } from '../utils/constants.js';
import { flush, freshWorker, seed, launch, fromSwitcherPage, fromPage, send } from './helpers/background.js';
import { getSnippets } from '../utils/snippets.js';
import { translate } from '../utils/translations.js';

freshWorker();
const menu = (id) => chrome._data.menus.get(id);
const settle = async (milliseconds = 200) => { await vi.advanceTimersByTimeAsync(milliseconds); await flush(20); };
const toasts = () => chrome.tabs.sendMessage.mock.calls.filter(([, message]) => message.type === MESSAGE.PAGE_TOAST).map(([tabId, message]) => [tabId, message.text]);
const snippet = (id, fields = {}) => ({ id, name: id, abbreviation: '', body: 'Text of ' + id, folder: '', uses: 0, used: 0, t: 1, ...fields });
const store = async (list, settings) => { await chrome.storage.local.set({ [KEY.SNIPPETS]: { list, seeded: true, ...(settings ? { settings } : {}) } }); await settle(); };
const usesOf = async (id) => (await getSnippets()).list.find((item) => item.id === id).uses;
// What the page's frames answer: snippets.js's claim of its field, snippet-insert.js's status, the selected text.
let page;
beforeEach(() => {
  page = { claim: { focused: true, at: 1 }, status: 'inserted', selection: '' };
  chrome.scripting.executeScript.mockImplementation(async ({ target, func }) => {
    if (!func) return [{ frameId: 0, result: undefined }];
    if (func.name === 'claimSnippetField') return page.claim ? [{ frameId: target.allFrames ? 3 : 0, result: page.claim }] : [{ frameId: 0, result: null }];
    if (func.name === 'snippetInsertInPage') return [{ frameId: target.frameIds[0], result: page.status }];
    if (func.name === 'selectedPageText') return [{ frameId: target.frameIds[0], result: page.selection }];
    return [{ frameId: 0, result: undefined }];
  });
});
// The calls of snippet-insert.js made in the page: [call, job, frameId].
const insertCalls = () => chrome.scripting.executeScript.mock.calls.map(([details]) => details).filter((details) => details.func && details.func.name === 'snippetInsertInPage').map((details) => [...details.args, details.target.frameIds[0]]);
async function click(menuItemId, tab, info = {}) {
  chrome.contextMenus.onClicked._emit({ menuItemId, ...info }, tab && structuredClone(tab));
  await settle();
}

describe('the right-click menus', () => {
  it('in a field: "Insert snippet" with the most used ones and "More snippets…", once there is one; on a selection: save it', async () => {
    expect(menu('snippet')).toBeUndefined();
    expect(menu('snippet-save')).toMatchObject({ title: translate('menuSaveSnippet'), contexts: ['selection'] });
    expect(menu('snippets')).toMatchObject({ title: translate('snippetsTitle'), contexts: ['action'] });
    await store([snippet('aaa', { name: 'Address', abbreviation: ';addr', uses: 2 }), snippet('bbb', { name: 'Signature', uses: 7 })]);
    expect(menu('snippet')).toMatchObject({ title: translate('menuInsertSnippet'), contexts: ['editable'] });
    const items = [...chrome._data.menus.values()].filter((item) => item.parentId === 'snippet').map((item) => item.id);
    expect(items).toEqual(['snippet:bbb', 'snippet:aaa', 'snippet-separator', 'snippet:more']);
    expect(menu('snippet:aaa').title).toBe('Address   ;addr');
    expect(menu('snippet:more').title).toBe(translate('menuMoreSnippets'));
    await store([snippet('empty', { body: '' })]); // (nothing to put in)
    expect(menu('snippet')).toBeUndefined();
  });

  it('a snippet chosen goes into that frame’s field, filled in, and counts as used; no field there: the page says so', async () => {
    const { tab } = seed('https://mail.example/compose');
    chrome._data.tabs.find((x) => x.id === tab.id).title = 'Compose';
    await store([snippet('aaa', { name: 'Link', body: '{title} {url}{cursor}' })]);
    await click('snippet:aaa', { ...tab, title: 'Compose' }, { frameId: 2, editable: true });
    expect(chrome.scripting.executeScript).toHaveBeenCalledWith({ target: { tabId: tab.id, frameIds: [2] }, files: ['utils/page-tool-ui.js', 'snippet-insert.js'] });
    const [[call, job, frameId]] = insertCalls();
    expect([call, frameId]).toEqual(['run', 2]);
    expect(job).toMatchObject({ name: 'Link', parts: ['Compose https://mail.example/compose', { kind: 'cursor' }], fields: [], clipboard: false, claimed: false });
    expect(job.texts.insert).toBe(translate('snippetFormInsert'));
    expect(await usesOf('aaa')).toBe(1);
    page.status = 'no-field';
    await click('snippet:aaa', tab, { frameId: 0 });
    expect(await usesOf('aaa')).toBe(1);
    expect(toasts()).toEqual([[tab.id, translate('pageToastSnippetNoField')]]);
  });

  it('"More snippets…" shows the picker in that frame, every snippet in it (the most used first)', async () => {
    const { tab } = seed();
    await store([snippet('aaa', { name: 'A', body: 'x'.repeat(5000) }), snippet('bbb', { name: 'B', uses: 3 })]);
    page.status = 'picker';
    await click('snippet:more', tab, { frameId: 1 });
    const [[call, job, frameId]] = insertCalls();
    expect([call, frameId]).toEqual(['picker', 1]);
    expect(job.snippets.map((item) => item.id)).toEqual(['bbb', 'aaa']);
    expect(job.snippets[1].body.length).toBe(1500); // (enough for the preview)
    expect(toasts()).toEqual([]);
  });

  it('"Save selection as a snippet" saves the selected text and opens the Snippets dialog on it', async () => {
    const { tab } = seed();
    await store([]);
    page.selection = 'Kind regards,\nAnn';
    await click('snippet-save', tab, { frameId: 0, selectionText: 'Kind regards, Ann' });
    const [saved] = (await getSnippets()).list;
    expect(saved).toMatchObject({ name: 'Kind regards,', body: 'Kind regards,\nAnn', abbreviation: '' });
    expect(launch().context).toMatchObject({ sourceTab: tab.id, show: 'snippets:' + saved.id });
    // Nothing selected in a field: the page's selection the browser gave.
    page.selection = '';
    await click('snippet-save', tab, { frameId: 0, selectionText: 'Just this' });
    expect((await getSnippets()).list.map((item) => item.body)).toEqual(['Kind regards,\nAnn', 'Just this']);
  });

  it('the toolbar button’s "Snippets" opens the dialog', async () => {
    const { tab } = seed();
    await click('snippets', tab);
    expect(launch().context).toMatchObject({ sourceTab: tab.id, show: 'snippets' });
  });
});

describe('the "Insert a snippet" shortcut', () => {
  it('shows the picker in the frame whose field has the focus; with none, the page says so', async () => {
    const { tab } = seed();
    await store([snippet('aaa')]);
    page.status = 'picker';
    chrome.commands.onCommand._emit('insert-snippet', structuredClone(tab));
    await settle();
    expect(insertCalls().map(([call, job, frameId]) => [call, job.claimed, frameId])).toEqual([['picker', true, 3]]);
    await settle(500);
    page.claim = null;
    chrome.commands.onCommand._emit('insert-snippet', structuredClone(tab));
    await settle();
    expect(insertCalls()).toHaveLength(1);
    expect(toasts()).toEqual([[tab.id, translate('pageToastSnippetNoField')]]);
  });

  it('one press heard twice (the shortcut and the page’s Alt+Shift+Space): one picker', async () => {
    const { tab } = seed();
    page.status = 'picker';
    chrome.commands.onCommand._emit('insert-snippet', structuredClone(tab));
    send({ type: MESSAGE.SNIPPET, action: 'picker' }, fromPage(tab));
    await settle();
    expect(insertCalls()).toHaveLength(1);
  });
});

describe('an abbreviation typed in a page', () => {
  it('is replaced by its snippet (unless expanding is off, or off on that site); only from a page', async () => {
    const { tab } = seed('https://mail.example/');
    await store([snippet('aaa', { abbreviation: ';sig', body: 'Best, Ann' })]);
    send({ type: MESSAGE.SNIPPET, action: 'expand', abbreviation: ';sig', after: ' ' }, fromPage(tab));
    await settle();
    expect(insertCalls().map(([call, job]) => [call, job.remove, job.after, job.claimed, job.parts])).toEqual([['run', ';sig', ' ', true, ['Best, Ann']]]);
    expect(await usesOf('aaa')).toBe(1);
    send({ type: MESSAGE.SNIPPET, action: 'expand', abbreviation: ';nothing' }, fromPage(tab));
    send({ type: MESSAGE.SNIPPET, action: 'expand', abbreviation: ';sig' }, fromSwitcherPage());
    await settle();
    expect(insertCalls()).toHaveLength(1);
    await store([snippet('aaa', { abbreviation: ';sig', body: 'Best, Ann' })], { expand: true, trigger: 'instant', sitesOff: ['mail.example'] });
    send({ type: MESSAGE.SNIPPET, action: 'expand', abbreviation: ';sig' }, fromPage(tab));
    await settle();
    await store([snippet('aaa', { abbreviation: ';sig', body: 'Best, Ann' })], { expand: false, trigger: 'instant', sitesOff: [] });
    send({ type: MESSAGE.SNIPPET, action: 'expand', abbreviation: ';sig' }, fromPage(tab));
    await settle();
    expect(insertCalls()).toHaveLength(1);
  });
});

describe('a snippet chosen in the palette', () => {
  it('goes into the field the switcher covered, once it has closed', async () => {
    const { tab } = seed('https://mail.example/');
    await store([snippet('aaa', { body: 'Hello' })]);
    const sent = send({ type: MESSAGE.SNIPPET, action: 'palette', id: 'aaa', tabId: tab.id }, fromSwitcherPage(tab));
    expect(sent.result).toBe(true);
    await settle();
    expect(sent.respond).toHaveBeenCalledWith({ insert: true });
    expect(insertCalls()).toEqual([]);
    send({ type: MESSAGE.CLOSED, reason: 'cancel' }, fromSwitcherPage(tab));
    await settle();
    expect(insertCalls().map(([call, job, frameId]) => [call, job.parts, job.claimed, frameId])).toEqual([['run', ['Hello'], true, 3]]);
  });

  it('with no field there (or from a page), it isn’t: the switcher copies it', async () => {
    const { tab } = seed('https://mail.example/');
    await store([snippet('aaa', { body: 'Hello' })]);
    page.claim = null;
    const sent = send({ type: MESSAGE.SNIPPET, action: 'palette', id: 'aaa', tabId: tab.id }, fromSwitcherPage(tab));
    await settle();
    expect(sent.respond).toHaveBeenCalledWith({ insert: false });
    expect(send({ type: MESSAGE.SNIPPET, action: 'palette', id: 'aaa', tabId: tab.id }, fromPage(tab)).result).toBeUndefined();
    send({ type: MESSAGE.CLOSED, reason: 'cancel' }, fromSwitcherPage(tab));
    await settle();
    expect(insertCalls()).toEqual([]);
  });
});

it('forgets the menu’s snippets when they change', async () => {
  await store([snippet('aaa', { name: 'One' })]);
  expect(menu('snippet:aaa').title).toBe('One');
  await store([snippet('aaa', { name: 'Renamed' })]);
  expect(menu('snippet:aaa').title).toBe('Renamed');
});
