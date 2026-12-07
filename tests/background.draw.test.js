// background.js, drawings: draw.js goes only into pages that have drawings shown (as they finish loading) or where the Draw
// page tool opens; what a page asks changes its own page's drawings only, and nothing is kept from a private window.
import { describe, it, expect, vi } from 'vitest';
import { MESSAGE } from '../utils/constants.js';
import { getDrawing, saveDrawing, drawingPageKey, setDrawingHidden, getDrawingIndex } from '../utils/drawings.js';
import { environment, flush, freshWorker, seed, send, fromPage, fromSwitcherPage } from './helpers/background.js';

freshWorker();
const settle = async () => { await vi.advanceTimersByTimeAsync(50); await flush(20); };
const injected = () => chrome.scripting.executeScript.mock.calls.map(([details]) => details.files ? details.files.at(-1) : details.func.name).filter((name) => /draw|pageAnchors/i.test(name));
const complete = async (tab, url = tab.url) => {
  Object.assign(chrome._data.tabs.find((x) => x.id === tab.id), { url, status: 'complete' });
  chrome.tabs.onUpdated._emit(tab.id, { status: 'complete' }, { ...tab, url, status: 'complete' });
  await settle();
};
const ask = async (message, sender) => { const { respond } = send({ type: MESSAGE.DRAW, ...message }, sender); await settle(); return respond.mock.calls[0] && respond.mock.calls[0][0]; };
const box = (id, extra = {}) => ({ id, kind: 'rect', x: 10, y: 20, width: 100, height: 60, stroke: '#ef4444', strokeWidth: 3, opacity: 0.8, z: 0, ...extra });
const INJECTED = ['pageAnchors', 'drawingGeometry', 'draw.js'];

describe('shown where there are some', () => {
  it('a page that finishes loading gets draw.js only when it has drawings shown; once there, it is told to draw again', async () => {
    const { tab } = seed('https://plain.example/');
    await complete(tab);
    expect(injected()).toEqual([]);
    await saveDrawing('https://drawn.example/page', 'Drawn', { put: [box('abcdef01')] });
    await complete(tab, 'https://drawn.example/page#part');
    expect(injected()).toEqual(INJECTED);
    chrome.tabs.sendMessage.mockResolvedValueOnce(true);
    await complete(tab);
    expect(chrome.tabs.sendMessage).toHaveBeenLastCalledWith(tab.id, { type: MESSAGE.DRAW, action: 'refresh' }, { frameId: 0 });
    expect(injected()).toHaveLength(3);
  });

  it('a private tab isn’t given drawings as it loads; a page whose drawings are hidden isn’t either', async () => {
    await saveDrawing('https://drawn.example/page', 'Drawn', { put: [box('abcdef01')] });
    const { tab: secret } = seed('https://drawn.example/page', { incognito: true });
    await complete({ ...secret, incognito: true });
    expect(injected()).toEqual([]);
    const { tab } = seed('https://drawn.example/page');
    expect(await ask({ action: 'hide', hidden: true }, fromPage(tab))).toEqual({ hidden: true });
    await complete(tab);
    expect(injected()).toEqual([]);
    expect(await ask({ action: 'hide', hidden: false }, fromPage(tab))).toEqual({ hidden: false });
    await complete(tab);
    expect(injected()).toEqual(INJECTED);
  });

  it('the page tool starts drawing: put in first when it isn’t there, told to toggle; a page it can’t run in says so', async () => {
    const { tab } = seed('https://plain.example/');
    const say = vi.fn();
    chrome.tabs.sendMessage.mockResolvedValue(true);
    await environment.background.pageTool(structuredClone(tab), 'draw', say);
    expect(injected()).toEqual(INJECTED);
    expect(chrome.tabs.sendMessage).toHaveBeenLastCalledWith(tab.id, { type: MESSAGE.DRAW, action: 'toggle' }, { frameId: 0 });
    await environment.background.pageTool(structuredClone(tab), 'draw', say);
    expect(injected()).toHaveLength(3); // (already there: only told)
    expect(say).not.toHaveBeenCalled();
    const { tab: own } = seed(environment.background.SWITCHER_URL);
    await environment.background.pageTool(structuredClone(own), 'draw', say);
    expect(say).toHaveBeenLastCalledWith('Page tools can’t run on this page');
  });
});

describe('what a page asks', () => {
  it('state and save: about its own page only, with its texts, its pictures, and the address it is about', async () => {
    const { tab } = seed('https://page.example/a?b=1#top');
    const empty = await ask({ action: 'state' }, fromPage(tab));
    expect(empty).toMatchObject({ items: [], images: {}, hidden: false, key: drawingPageKey(tab.url) });
    expect(empty.texts).toMatchObject({ undo: 'Undo', tools: { pen: 'Pen', marker: 'Highlighter' }, colors: { black: 'Black', pink: 'Pink' }, full: expect.stringContaining('500') });
    expect(Object.keys(empty.texts.patterns)).toEqual(['solid', 'hatch', 'cross', 'dots']);
    const image = 'data:image/webp;base64,AAAA';
    const saved = await ask({ action: 'save', key: empty.key, put: [box('abcdef01'), { id: 'image0001', kind: 'image', image: 'picture01', x: 0, y: 0, width: 40, height: 30, z: 1 }], remove: [], images: { picture01: image } }, fromPage(tab));
    expect(saved).toMatchObject({ count: 2, images: ['picture01'] });
    const state = await ask({ action: 'state' }, fromPage(tab));
    expect(state.items.map((item) => item.id)).toEqual(['abcdef01', 'image0001']);
    expect(state.images).toEqual({ picture01: image });
    expect(state.rev).toBe(saved.rev);
    await ask({ action: 'save', key: empty.key, put: [], remove: ['image0001'], images: {} }, fromPage(tab));
    expect((await getDrawing(tab.url)).images).toEqual({});
  });

  it('a save about an address the tab has left since is refused (the page draws again)', async () => {
    const { tab } = seed('https://page.example/a');
    expect(await ask({ action: 'save', key: drawingPageKey('https://page.example/old'), put: [box('abcdef01')] }, fromPage(tab))).toEqual({ moved: true });
    expect((await getDrawing(tab.url)).items).toEqual([]);
  });

  it('in a private window: the texts, nothing kept', async () => {
    const { tab } = seed('https://page.example/a', { incognito: true });
    const secret = { ...structuredClone(tab), incognito: true };
    expect(await ask({ action: 'state' }, fromPage(secret))).toMatchObject({ private: true, items: [], texts: { private: 'Drawings aren’t kept in private windows' } });
    expect(await ask({ action: 'save', key: drawingPageKey(tab.url), put: [box('abcdef01')] }, fromPage(secret))).toEqual({});
    expect((await getDrawing(tab.url)).items).toEqual([]);
  });

  it('no answer for a frame, the switcher, another extension or a page it can’t run in', async () => {
    const { tab } = seed('https://page.example/a');
    expect(send({ type: MESSAGE.DRAW, action: 'state' }, { ...fromPage(tab), frameId: 2 }).result).toBeUndefined();
    expect(send({ type: MESSAGE.DRAW, action: 'state' }, fromSwitcherPage(tab)).result).toBeUndefined();
    expect(send({ type: MESSAGE.DRAW, action: 'state' }, { ...fromPage(tab), id: 'another-extension' }).result).toBeUndefined();
    const { tab: settings } = seed('chrome://settings/');
    expect(send({ type: MESSAGE.DRAW, action: 'state' }, fromPage(settings)).result).toBeUndefined();
  });

  it('a page full of objects says so; the same page in another tab is given the drawings too', async () => {
    const { tab } = seed('https://page.example/a');
    const { tab: twin } = seed('https://page.example/a#elsewhere');
    const key = drawingPageKey(tab.url);
    expect(await ask({ action: 'save', key, put: [box('abcdef01')] }, fromPage(tab))).toMatchObject({ count: 1 });
    expect(chrome.scripting.executeScript).toHaveBeenCalledWith(expect.objectContaining({ target: { tabId: twin.id, frameIds: [0] }, files: ['utils/page-tool-ui.js', 'draw.js'] }));
    const many = Array.from({ length: 499 }, (_, i) => box('item' + String(i).padStart(4, '0'), { z: i + 1 }));
    expect(await ask({ action: 'save', key, put: many }, fromPage(tab))).toMatchObject({ count: 500 });
    const over = await ask({ action: 'save', key, put: [box('toomany01', { z: 600 })] }, fromPage(tab));
    expect(over).toMatchObject({ count: 500, full: true });
  });
});

describe('the switcher’s Drawings', () => {
  it('shows the page: its tab (given draw.js), else a new one; drawings put away are shown again; nothing for an address that can’t have any', async () => {
    const { tab } = seed('https://page.example/a');
    await saveDrawing('https://page.example/a', 'A', { put: [box('abcdef01')] });
    await setDrawingHidden('https://page.example/a', true);
    expect(await ask({ action: 'open', url: 'https://page.example/a#x' }, fromSwitcherPage())).toEqual({ ok: true });
    expect(chrome.tabs.update).toHaveBeenCalledWith(tab.id, { active: true });
    expect(injected()).toEqual(INJECTED);
    expect((await getDrawingIndex())[drawingPageKey(tab.url)].hidden).toBeUndefined();
    expect(await ask({ action: 'open', url: 'https://elsewhere.example/b' }, fromSwitcherPage())).toEqual({ ok: true });
    expect(chrome.tabs.create).toHaveBeenLastCalledWith({ url: 'https://elsewhere.example/b' });
    expect(await ask({ action: 'open', url: 'javascript:alert(1)' }, fromSwitcherPage())).toEqual({ ok: false });
    const created = chrome.tabs.create.mock.calls.length;
    expect(await ask({ action: 'open', url: 'https://other.example/' }, fromPage(tab))).toEqual({}); // (a page can’t)
    expect(chrome.tabs.create.mock.calls).toHaveLength(created);
  });
});
