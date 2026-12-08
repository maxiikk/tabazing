// background.js: "Edit image" (a picture's right-click menu, the media downloader's Edit) opening the photo editor next to the
// tab, and the editor taking the picture the background fetched for it (utils/photo-editor/handoff.js).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { MESSAGE } from '../utils/constants.js';
import { flush, freshWorker, seed, fromSwitcherPage, fromPage, send } from './helpers/background.js';

const kept = vi.hoisted(() => []);
vi.mock('../utils/studio-handoff.js', async (importOriginal) => ({
  ...(await importOriginal()),
  putFile: async (blob, parts) => { kept.push({ blob, parts }); return `file-${kept.length}`; },
}));

freshWorker();
afterEach(() => { vi.unstubAllGlobals(); kept.length = 0; });

const EDITOR = `chrome-extension://${chrome.runtime.id}/markup/photo-editor.html`;
const editorTabs = () => chrome.tabs.create.mock.calls.map(([options]) => options).filter((options) => options.url.startsWith(EDITOR));
async function click(menuItemId, tab, info = {}) {
  chrome.contextMenus.onClicked._emit({ menuItemId, ...info }, structuredClone(tab));
  await vi.advanceTimersByTimeAsync(1000);
  await flush(20);
}
// The editor opened at `url` asking for its picture → the answer.
async function take(url) {
  const { result, respond } = send({ type: MESSAGE.PHOTO_EDITOR, action: 'take', key: new URL(url).searchParams.get('pending') }, { id: chrome.runtime.id, url });
  expect(result).toBe(true);
  for (let i = 0; i < 20 && !respond.mock.calls.length; i++) await flush();
  return respond.mock.calls[0][0];
}

describe('Edit image', () => {
  it('a picture’s right-click menu: the editor opens next to the tab and takes the picture, fetched with the page as Referer', async () => {
    const { tab } = seed('https://site.test/gallery');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Blob(['picture']), { status: 200, headers: { 'content-type': 'image/jpeg' } })));
    await click('edit-image', tab, { srcUrl: 'https://cdn.site.test/photos/Sunset.jpg?w=800' });
    const [opened] = editorTabs();
    expect(opened).toMatchObject({ active: true, windowId: tab.windowId, index: tab.index + 1, openerTabId: tab.id });
    expect(fetch.mock.calls[0][0]).toBe('https://cdn.site.test/photos/Sunset.jpg?w=800');
    const referer = [...chrome._data.sessionRules.values()].find((rule) => rule.condition.requestDomains.includes('cdn.site.test'));
    expect(referer.action.requestHeaders).toEqual([{ header: 'referer', operation: 'set', value: 'https://site.test/gallery' }]);
    expect(await take(opened.url)).toEqual({ ok: true, file: 'file-1' });
    expect(kept[0].parts).toEqual({ name: 'Sunset', extension: 'jpg' });
    expect(kept[0].blob.type).toBe('image/jpeg');
    expect(await take(opened.url)).toEqual({ ok: false, reason: 'gone' });
  });

  it('...a data: picture is read as it is; one that can’t be fetched is said to the editor', async () => {
    const { tab } = seed('https://site.test/');
    await click('edit-image', tab, { srcUrl: 'data:image/png;base64,iVBORw0KGgo=' });
    expect(await take(editorTabs()[0].url)).toEqual({ ok: true, file: 'file-1' });
    expect(kept[0].blob.type).toBe('image/png');
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 404 })));
    await click('edit-image', tab, { srcUrl: 'https://site.test/missing.png' });
    expect(await take(editorTabs()[1].url)).toEqual({ ok: false, reason: 'unreadable' });
  });

  it('the media downloader’s Edit: the row’s picture, from its tab, under the row’s name; only the switcher may ask', async () => {
    const { tab } = seed('https://site.test/');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Blob(['webp']), { status: 200, headers: { 'content-type': 'image/webp' } })));
    const { result, respond } = send({ type: MESSAGE.MEDIA_FILES, action: 'edit-image', url: 'https://site.test/a.webp', tabId: tab.id, name: 'Cover.webp' }, fromSwitcherPage());
    expect(result).toBe(true);
    for (let i = 0; i < 20 && !respond.mock.calls.length; i++) await flush();
    expect(respond).toHaveBeenCalledWith({ ok: true });
    expect(await take(editorTabs()[0].url)).toEqual({ ok: true, file: 'file-1' });
    expect(kept[0].parts).toEqual({ name: 'Cover', extension: 'webp' });

    expect(send({ type: MESSAGE.MEDIA_FILES, action: 'edit-image', url: 'https://site.test/a.webp', tabId: tab.id }, fromPage(tab)).result).toBeUndefined();
    expect(send({ type: MESSAGE.PHOTO_EDITOR, action: 'take', key: 'x' }, fromPage(tab)).result).toBeUndefined();
  });
});
