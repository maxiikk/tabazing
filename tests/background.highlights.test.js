// background.js, page highlights: highlighter.js goes only into pages that have highlights (as they finish loading) or
// where one is being made (the hook, the right-click menu); what a page asks changes its own page's highlights only;
// the switcher's Highlights opens a page at one of them.
import { describe, it, expect, vi } from 'vitest';
import { MESSAGE, KEY } from '../utils/constants.js';
import { addHighlight, getHighlights, highlightKey } from '../utils/highlights.js';
import { environment, flush, freshWorker, seed, send, fromPage, fromSwitcherPage } from './helpers/background.js';

freshWorker();
const settle = async () => { await vi.advanceTimersByTimeAsync(50); await flush(20); };
const injected = () => chrome.scripting.executeScript.mock.calls.map(([details]) => details.files ? details.files.at(-1) : details.func.name).filter((name) => /highlight|selection/i.test(name));
const complete = async (tab, url = tab.url) => {
  Object.assign(chrome._data.tabs.find((x) => x.id === tab.id), { url, status: 'complete' });
  chrome.tabs.onUpdated._emit(tab.id, { status: 'complete' }, { ...tab, url, status: 'complete' });
  await settle();
};
const ask = async (message, sender) => { const { respond } = send({ type: MESSAGE.HIGHLIGHT, ...message }, sender); await settle(); return respond.mock.calls[0] && respond.mock.calls[0][0]; };

describe('drawn where there are some', () => {
  it('a page that finishes loading gets the highlighter only when it has highlights; once there, it is told to draw again', async () => {
    const { tab } = seed('https://plain.example/');
    await complete(tab);
    expect(injected()).toEqual([]);
    await addHighlight('https://marked.example/page', 'Marked', { exact: 'words' });
    await complete(tab, 'https://marked.example/page#section');
    expect(chrome.scripting.insertCSS).toHaveBeenCalledWith(expect.objectContaining({ target: { tabId: tab.id, frameIds: [0] } }));
    expect(injected()).toEqual(['highlightAnchoring', 'selectionInsights', 'highlighter.js']);
    chrome.tabs.sendMessage.mockResolvedValueOnce(true);
    await complete(tab);
    expect(chrome.tabs.sendMessage).toHaveBeenLastCalledWith(tab.id, { type: MESSAGE.HIGHLIGHT, action: 'refresh' }, { frameId: 0 });
    expect(injected()).toHaveLength(3);
  });

  it('never in the extension’s own pages, nor private tabs', async () => {
    await addHighlight('https://marked.example/', 'Marked', { exact: 'words' });
    const { tab } = seed('https://marked.example/');
    Object.assign(chrome._data.tabs.find((x) => x.id === tab.id), { incognito: true });
    chrome.tabs.onUpdated._emit(tab.id, { status: 'complete' }, { ...tab, incognito: true, status: 'complete' });
    await settle();
    chrome.tabs.onUpdated._emit(tab.id, { status: 'complete' }, { ...tab, url: environment.background.SWITCHER_URL, status: 'complete' });
    await settle();
    expect(injected()).toEqual([]);
  });

  it('the right-click menu’s Highlight puts it in and has it highlight the selection; not in a frame', async () => {
    const { tab } = seed('https://plain.example/');
    chrome.contextMenus.onClicked._emit({ menuItemId: 'highlight-note', frameId: 0 }, structuredClone(tab));
    await settle();
    expect(injected()).toEqual(['highlightAnchoring', 'selectionInsights', 'highlighter.js']);
    expect(chrome.tabs.sendMessage).toHaveBeenCalledWith(tab.id, { type: MESSAGE.HIGHLIGHT, action: 'note' }, { frameId: 0 });
    vi.clearAllMocks();
    chrome.contextMenus.onClicked._emit({ menuItemId: 'highlight', frameId: 3 }, structuredClone(tab));
    await settle();
    expect(injected()).toEqual([]);
  });
});

describe('what a page asks', () => {
  it('state, add, update, remove: about its own page only', async () => {
    const { tab } = seed('https://page.example/a');
    await chrome.storage.local.set({ notes: { [highlightKey(tab.url)]: { n: 'Page note', t: 1 } } });
    const added = await ask({ action: 'add', title: 'A', item: { id: 'abcdef01', exact: 'text', color: 'pink', url: 'https://other.example/' } }, fromPage(tab));
    expect(added.item).toMatchObject({ id: 'abcdef01', exact: 'text', color: 'pink' });
    expect(Object.keys(await getHighlights())).toEqual([highlightKey(tab.url)]);
    const state = await ask({ action: 'state' }, fromPage(tab));
    expect(state).toMatchObject({ items: [{ id: 'abcdef01' }], note: 'Page note', toolbar: true });
    expect(state.texts.copyLink).toBe('Copy with link');
    expect((await ask({ action: 'update', id: 'abcdef01', note: 'why' }, fromPage(tab))).item.note).toBe('why');
    expect((await ask({ action: 'remove', ids: ['abcdef01'] }, fromPage(tab))).removed).toHaveLength(1);
    expect(await getHighlights()).toEqual({});
  });

  it('colours of one’s own: their style put in the page; the ones used lately, on any page, newest first, offered in its state', async () => {
    const { tab } = seed('https://page.example/a');
    await addHighlight('https://other.example/', 'Other', { exact: 'older', color: '#112233' });
    vi.advanceTimersByTime(10);
    await addHighlight('https://third.example/', 'Third', { exact: 'newer', color: '#445566' });
    vi.advanceTimersByTime(10);
    await addHighlight('https://other.example/', 'Other', { exact: 'again', color: '#112233' });
    await addHighlight('https://fourth.example/', 'Fourth', { exact: 'named', color: 'cyan' });
    expect((await ask({ action: 'state' }, fromPage(tab))).customs).toEqual(['#112233', '#445566']);
    vi.clearAllMocks();
    await ask({ action: 'colors', colors: ['#445566', 'red', 'bad'] }, fromPage(tab));
    expect(chrome.scripting.insertCSS).toHaveBeenCalledTimes(1);
    const [details] = chrome.scripting.insertCSS.mock.calls[0];
    expect(details.target).toEqual({ tabId: tab.id, frameIds: [0] });
    expect(details.css).toContain('::highlight(windowful-custom-445566)');
    expect(details.css).not.toContain('red');
    await ask({ action: 'colors', colors: ['blue'] }, fromPage(tab));
    expect(chrome.scripting.insertCSS).toHaveBeenCalledTimes(1);
  });

  it('the selection’s tools: the assistant asked about it, a web search (the site’s too), Google Translate, an address, each in a tab beside the page', async () => {
    const { tab } = seed('https://page.example/a');
    const opened = () => chrome.tabs.create.mock.calls.map(([details]) => details);
    const state = await ask({ action: 'state' }, fromPage(tab));
    expect(state).toMatchObject({ insights: true, translateTo: 'en' });
    expect(state.texts.ask).toBe('Ask Claude');
    expect(await ask({ action: 'ask', kind: 'question', text: 'Some words', question: '  ' }, fromPage(tab))).toEqual({});
    expect(await ask({ action: 'ask', kind: 'explain', text: 'Some words' }, fromPage(tab))).toEqual({ ok: true });
    expect(opened()[0]).toMatchObject({ index: tab.index + 1, openerTabId: tab.id, windowId: tab.windowId, active: true });
    const [address, prompt] = opened()[0].url.split('?q=');
    expect([address, decodeURIComponent(prompt)]).toEqual(['https://claude.ai/new', `Explain this from “${tab.title || 'page.example'}” (${tab.url}) simply:\n\nSome words`]);
    await ask({ action: 'search', text: 'Some  words', site: true }, fromPage(tab));
    expect(opened()[1].url).toBe('https://www.google.com/search?q=Some%20words%20site%3Apage.example');
    chrome.search = { query: vi.fn(async () => {}) };
    await ask({ action: 'search', text: 'Other words' }, fromPage(tab));
    expect(chrome.search.query).toHaveBeenCalledWith({ text: 'Other words', tabId: chrome._data.tabs.at(-1).id });
    delete chrome.search;
    await ask({ action: 'translate', text: 'Hallo Welt', to: 'he' }, fromPage(tab));
    expect(opened().at(-1).url).toBe('https://translate.google.com/?sl=auto&tl=iw&text=Hallo%20Welt&op=translate');
    expect(await ask({ action: 'open', url: 'javascript:alert(1)' }, fromPage(tab))).toEqual({});
    await ask({ action: 'open', url: 'https://example.com/x' }, fromPage(tab));
    expect(opened().at(-1).url).toBe('https://example.com/x');
    await ask({ action: 'translateTo', to: 'fr' }, fromPage(tab));
    expect((await ask({ action: 'state' }, fromPage(tab))).translateTo).toBe('fr');
  });

  it('money at the day’s rate (another currency when it is already yours), words counted, a snippet kept', async () => {
    const { tab } = seed('https://page.example/a');
    await chrome.storage.local.set({ [KEY.RATES]: { rates: { USD: 1, EUR: 0.9 }, updated: Date.UTC(2026, 11, 3, 12), t: Date.now() } });
    const rate = await ask({ action: 'rate', amount: 100, currency: 'USD' }, fromPage(tab));
    expect(rate).toMatchObject({ to: 'EUR', note: 'Rate of Dec 3, 2026, from open.er-api.com' });
    expect(rate.value).toBeCloseTo(90);
    expect(await ask({ action: 'rate', amount: 100, currency: 'usd' }, fromPage(tab))).toEqual({});
    expect(await ask({ action: 'rate', amount: 100, currency: 'XYZ' }, fromPage(tab))).toEqual({ failed: true });
    expect(await ask({ action: 'stats', words: 460, characters: 2000 }, fromPage(tab))).toEqual({ text: '460 words · 2,000 characters · 2 minutes to read' });
    const kept = await ask({ action: 'snippet', text: 'Keep this' }, fromPage(tab));
    expect(kept.id).toEqual(expect.any(String));
    expect(await ask({ action: 'snippet', text: '   ' }, fromPage(tab))).toEqual({});
  });

  it('nothing from a frame, nor from a page that isn’t the extension’s content script', async () => {
    const { tab } = seed('https://page.example/a');
    expect(await ask({ action: 'add', item: { id: 'abcdef01', exact: 'text' } }, { ...fromPage(tab), frameId: 2 })).toBeUndefined();
    expect(await ask({ action: 'add', item: { id: 'abcdef01', exact: 'text' } }, { ...fromPage(tab), id: 'another-extension' })).toBeUndefined();
    expect(await getHighlights()).toEqual({});
  });

  it('the switcher opens a page at a highlight: its tab shown and told to go there', async () => {
    const { tab } = seed('https://page.example/a');
    seed('https://other.example/');
    chrome.tabs.sendMessage.mockResolvedValue(true);
    environment.background.paintedTabs.add(tab.id);
    expect(await ask({ action: 'open', url: 'https://page.example/a#x', id: 'abcdef01' }, fromSwitcherPage())).toEqual({ ok: true });
    expect(chrome.tabs.update).toHaveBeenCalledWith(tab.id, { active: true });
    expect(chrome.tabs.sendMessage).toHaveBeenCalledWith(tab.id, { type: MESSAGE.HIGHLIGHT, action: 'focus', id: 'abcdef01' }, { frameId: 0 });
  });
});
