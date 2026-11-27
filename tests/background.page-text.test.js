// background.js: searching inside pages. A page's top frame sends its text (hotkey.js); the switcher asks which tabs'
// text has some words. Kept in memory and storage.session only, dropped with the tab, and when Settings turns it off.
import { describe, it, expect } from 'vitest';
import { MESSAGE, KEY, LIMITS, pageTextKey } from '../utils/constants.js';
import { environment, flush, freshWorker, seed, fromSwitcherPage, fromPage, send } from './helpers/background.js';

freshWorker();
const background = () => environment.background;
const answer = async (sent) => { await flush(10); return sent.respond.mock.calls[0] && sent.respond.mock.calls[0][0]; };

describe('a page’s text', () => {
  it('is kept (spaces collapsed) for its own tab, and found by every word, accents optional', async () => {
    const { tab } = seed('https://dev.azure.com/contoso/Shop/_build/results?buildId=9');
    expect(await answer(send({ type: MESSAGE.PAGE_TEXT, text: 'Step 4:   the  Retry policy gave up. Ελληνικά.' }, fromPage(tab)))).toEqual({ more: true });
    expect(chrome.storage.session._data.get(pageTextKey(tab.id))).toMatchObject({ u: tab.url, x: 'Step 4: the Retry policy gave up. Ελληνικά.' });
    const found = await answer(send({ type: MESSAGE.FIND_TEXT, query: 'retry policy' }, fromSwitcherPage()));
    expect(found.found).toEqual([expect.objectContaining({ tabId: tab.id, snippet: expect.stringContaining('Retry policy') })]);
    expect((await answer(send({ type: MESSAGE.FIND_TEXT, query: 'ελληνικα' }, fromSwitcherPage()))).found).toHaveLength(1);
    expect((await answer(send({ type: MESSAGE.FIND_TEXT, query: 'retry nothing' }, fromSwitcherPage()))).found).toEqual([]);
  });

  it('only from a page’s top frame, about itself; only the switcher may ask', async () => {
    const { tab } = seed();
    expect(send({ type: MESSAGE.PAGE_TEXT, text: 'secret words' }, { ...fromPage(tab), frameId: 2 }).result).toBeUndefined();
    expect(send({ type: MESSAGE.PAGE_TEXT, text: 'secret words' }, fromSwitcherPage()).result).toBeUndefined();
    expect(send({ type: MESSAGE.PAGE_TEXT, text: 42 }, fromPage(tab)).result).toBeUndefined();
    expect(send({ type: MESSAGE.FIND_TEXT, query: 'secret' }, fromPage(tab)).result).toBeUndefined();
    await flush();
    expect(chrome.storage.session._data.has(pageTextKey(tab.id))).toBe(false);
  });

  it('goes with its tab, and every page’s goes when Settings turns searching inside pages off (then pages are told to stop)', async () => {
    const { tab } = seed();
    await answer(send({ type: MESSAGE.PAGE_TEXT, text: 'alpha beta' }, fromPage(tab)));
    chrome.tabs.onRemoved._emit(tab.id, { windowId: tab.windowId, isWindowClosing: false });
    await flush();
    expect(chrome.storage.session._data.has(pageTextKey(tab.id))).toBe(false);
    expect((await answer(send({ type: MESSAGE.FIND_TEXT, query: 'alpha' }, fromSwitcherPage()))).found).toEqual([]);

    const other = seed('https://other.example/').tab;
    await answer(send({ type: MESSAGE.PAGE_TEXT, text: 'gamma delta' }, fromPage(other)));
    await chrome.storage.local.set({ [KEY.PREFERENCES]: { searchPages: false } });
    await flush(10);
    expect(chrome.storage.session._data.has(pageTextKey(other.id))).toBe(false);
    expect(await answer(send({ type: MESSAGE.PAGE_TEXT, text: 'gamma delta' }, fromPage(other)))).toEqual({ more: false });
  });

  it('a worker started again reads the texts back from storage.session', async () => {
    const { tab } = seed();
    await chrome.storage.session.set({ [pageTextKey(tab.id)]: { u: tab.url, x: 'kept while the worker slept', t: 1 }, [pageTextKey(77)]: 'not a text' });
    const found = await answer(send({ type: MESSAGE.FIND_TEXT, query: 'worker slept' }, fromSwitcherPage()));
    expect(found.found.map((x) => x.tabId)).toEqual([tab.id]);
  });

  it('over the total, the pages read longest ago go', async () => {
    const { keepPageText, pageTexts } = background();
    const first = seed('https://one.example/').tab, second = seed('https://two.example/').tab;
    const big = 'x '.repeat(LIMITS.PAGE_TEXT_MAX);
    for (let i = 0; i < Math.ceil(LIMITS.PAGE_TEXT_TOTAL_BYTES / LIMITS.PAGE_TEXT_MAX); i++) await keepPageText(1000 + i, 'https://filler.example/' + i, big);
    await keepPageText(first.id, first.url, 'oldest words');
    await keepPageText(second.id, second.url, 'newest words');
    const total = [...pageTexts.values()].reduce((sum, page) => sum + new TextEncoder().encode(page.text).length, 0);
    expect(total).toBeLessThanOrEqual(LIMITS.PAGE_TEXT_TOTAL_BYTES); // (in bytes, as storage.session counts them)
    expect(pageTexts.has(1000)).toBe(false); // (read first: gone first)
    expect(pageTexts.has(second.id)).toBe(true);
  });
});
