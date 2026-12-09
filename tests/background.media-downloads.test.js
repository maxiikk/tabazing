// background.js + utils/media-downloads.js: the media downloader's background half (what tabs load, the page scans, sizes,
// downloads, deep search).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { MESSAGE, KEY, foundMediaKey, downloadJobKey } from '../utils/constants.js';
import { flush, freshWorker, seed, fromSwitcherPage, fromPage, send, launch } from './helpers/background.js';

freshWorker();
afterEach(() => vi.unstubAllGlobals());

const response = (tab, url, headers = {}, extra = {}) => chrome.webRequest.onResponseStarted._emit({
  tabId: tab.id, url, statusCode: 200, method: 'GET', type: 'media',
  responseHeaders: Object.entries(headers).map(([name, value]) => ({ name, value })), ...extra,
});
async function ask(message, tab) {
  const { result, respond } = send({ type: MESSAGE.MEDIA_FILES, ...message }, fromSwitcherPage());
  expect(result).toBe(true);
  for (let i = 0; i < 20 && !respond.mock.calls.length; i++) await flush();
  return respond.mock.calls[0][0];
}
const scanned = (items, frameId = 0, image = '') => chrome.scripting.executeScript.mockResolvedValue([{ frameId, result: { items, image } }]);

describe('what a tab\'s requests load', () => {
  it('keeps media responses by their headers, with the size, and skips the rest and small pictures', async () => {
    const { tab } = seed('https://site.test/watch');
    response(tab, 'https://cdn.test/v/clip.mp4?range=0-100', { 'Content-Type': 'video/mp4', 'Content-Range': 'bytes 0-100/5000000' }, { statusCode: 206 });
    response(tab, 'https://cdn.test/app.js', { 'Content-Type': 'text/javascript', 'Content-Length': '90000' });
    response(tab, 'https://cdn.test/icon.png', { 'Content-Type': 'image/png', 'Content-Length': '400' });
    response(tab, 'https://cdn.test/photo.jpg', { 'Content-Type': 'image/jpeg', 'Content-Length': '200000' });
    await flush();
    const { items } = await ask({ action: 'find', tabId: tab.id, scan: false });
    expect(items.map((item) => [item.url, item.kind, item.size])).toEqual([
      ['https://cdn.test/v/clip.mp4', 'video', 5000000],
      ['https://cdn.test/photo.jpg', 'image', 200000],
    ]);
    await vi.advanceTimersByTimeAsync(1100);
    expect(chrome.storage.session._data.get(foundMediaKey(tab.id)).items).toHaveLength(2);
  });

  it('a new page in the tab starts its list again; closing the tab forgets it', async () => {
    const { tab } = seed('https://site.test/a');
    response(tab, 'https://cdn.test/a.mp4', { 'Content-Type': 'video/mp4', 'Content-Length': '900000' });
    await flush();
    chrome.webRequest.onResponseStarted._emit({ tabId: tab.id, url: 'https://site.test/b', statusCode: 200, type: 'main_frame', responseHeaders: [{ name: 'Content-Type', value: 'text/html' }] });
    await flush();
    expect((await ask({ action: 'find', tabId: tab.id, scan: false })).items).toEqual([]);
    response(tab, 'https://cdn.test/b.mp4', { 'Content-Type': 'video/mp4', 'Content-Length': '900000' });
    await vi.advanceTimersByTimeAsync(1100);
    expect(chrome.storage.session._data.has(foundMediaKey(tab.id))).toBe(true);
    chrome.tabs.onRemoved._emit(tab.id, { windowId: tab.windowId, isWindowClosing: false });
    await flush();
    expect(chrome.storage.session._data.has(foundMediaKey(tab.id))).toBe(false);
  });

  it('YouTube\'s pieces are one item per format, with the length and size from the address', async () => {
    const { tab } = seed('https://www.youtube.com/watch?v=abc');
    response(tab, 'https://r1.googlevideo.com/videoplayback?id=abc&itag=137&clen=8000000&dur=60.5&mime=video%2Fmp4&range=0-5000&rn=1', { 'Content-Type': 'application/vnd.yt-ump' });
    response(tab, 'https://r1.googlevideo.com/videoplayback?id=abc&itag=137&clen=8000000&dur=60.5&mime=video%2Fmp4&range=5001-9000&rn=2', { 'Content-Type': 'application/vnd.yt-ump' });
    await flush();
    const { items } = await ask({ action: 'find', tabId: tab.id, scan: false });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: 'video', size: 8000000, duration: 60.5, height: 1080, videoOnly: true });
    expect(items[0].url).not.toContain('range=');
  });
});

describe('find', () => {
  it('scans every frame of the page in its own world, and checks what it says', async () => {
    const { tab } = seed('https://site.test/');
    scanned([
      { url: 'https://cdn.test/movie.mp4', kind: 'video', duration: 30, thumbnail: 'https://cdn.test/poster.jpg', title: 'Movie' },
      { url: 'javascript:alert(1)', kind: 'video' },
      { url: 'blob:https://site.test/1234', kind: 'video', recordable: true },
      { url: 'https://cdn.test/movie.mp4', kind: 'video', width: 1280, height: 720 },
      'nonsense',
    ]);
    const answer = await ask({ action: 'find', tabId: tab.id }, tab);
    expect(chrome.scripting.executeScript).toHaveBeenCalledWith(expect.objectContaining({ target: { tabId: tab.id, allFrames: true }, world: 'MAIN' }));
    expect(answer.ok).toBe(true);
    expect(answer.blocked).toBe(false);
    expect(answer.items.map((item) => item.format)).toEqual(['mp4', 'mse']);
    expect(answer.items[0]).toMatchObject({ duration: 30, height: 720, thumbnail: 'https://cdn.test/poster.jpg', name: 'movie', quality: '720p' });
    expect(answer.items[1].recordable).toBe(true);
  });

  it('a page it can\'t look into (the Web Store, no access) is said to be blocked', async () => {
    const { tab } = seed('https://site.test/');
    chrome.scripting.executeScript.mockRejectedValue(new Error('Cannot access contents of the page'));
    expect((await ask({ action: 'find', tabId: tab.id }, tab)).blocked).toBe(true);
  });

  it('only for the switcher', () => {
    const { tab } = seed('https://site.test/');
    expect(send({ type: MESSAGE.MEDIA_FILES, action: 'find', tabId: tab.id }, fromPage(tab)).result).toBeUndefined();
    expect(chrome.scripting.executeScript).not.toHaveBeenCalled();
  });
});

describe('probe', () => {
  it('asks a file\'s server its size, and reads a stream\'s playlist for its qualities and length', async () => {
    const { tab } = seed('https://site.test/');
    vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
      if (url.endsWith('.mp4')) return new Response(null, { status: 200, headers: { 'Content-Length': init.method === 'HEAD' ? '123456' : '0', 'Content-Type': 'video/mp4' } });
      if (url.endsWith('master.m3u8')) return new Response('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360\nlow.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=4000000,RESOLUTION=1920x1080\nhigh.m3u8\n');
      if (url.endsWith('high.m3u8')) return new Response('#EXTM3U\n#EXT-X-TARGETDURATION:10\n#EXTINF:10,\na.ts\n#EXTINF:10,\nb.ts\n#EXT-X-ENDLIST\n');
      return new Response('', { status: 404 });
    }));
    const { results } = await ask({ action: 'probe', tabId: tab.id, items: [
      { key: 'a', url: 'https://cdn.test/a.mp4', format: 'mp4' },
      { key: 'b', url: 'https://cdn.test/master.m3u8', format: 'hls' },
      { key: 'c', url: 'ftp://cdn.test/x.mp4', format: 'mp4' },
    ] }, tab);
    const byKey = Object.fromEntries(results.map((result) => [result.key, result]));
    expect(Object.keys(byKey).sort()).toEqual(['a', 'b']);
    expect(byKey.a).toMatchObject({ size: 123456, mime: 'video/mp4', estimated: false });
    expect(byKey.b).toMatchObject({ format: 'hls', duration: 20, live: false, height: 1080, size: 10000000, estimated: true });
    expect(byKey.b.variants.map((variant) => variant.height)).toEqual([1080, 360]);
    // The page is the Referer of the extension's own requests to those servers.
    const rules = await chrome.declarativeNetRequest.getSessionRules();
    expect(rules.length).toBe(2);
    expect(rules[0].action.requestHeaders[0]).toEqual({ header: 'referer', operation: 'set', value: 'https://site.test/' });
  });

  it('the list found again after the sizes keeps each file’s own key (else ticking one ticks them all)', async () => {
    const { tab } = seed('https://site.test/');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 200, headers: { 'Content-Length': '5000', 'Content-Type': 'video/mp4' } })));
    response(tab, 'https://cdn.test/one.mp4', { 'Content-Type': 'video/mp4' });
    response(tab, 'https://cdn.test/two.mp4', { 'Content-Type': 'video/mp4' });
    await flush();
    const { items } = await ask({ action: 'find', tabId: tab.id, scan: false });
    await ask({ action: 'probe', tabId: tab.id, items: items.map(({ key, url, format }) => ({ key, url, format })) }, tab);
    const again = (await ask({ action: 'find', tabId: tab.id, scan: false })).items;
    expect(again.map((item) => item.key)).toEqual(items.map((item) => item.key));
    expect(new Set(again.map((item) => item.key)).size).toBe(2);
  });

  it('a file its server says isn’t there (404 to the HEAD) is not asked for again with a GET', async () => {
    const { tab } = seed('https://site.test/');
    const fetched = vi.fn(async (url, init = {}) => (url.includes('gone') ? new Response(null, { status: 404 })
      : new Response(null, { status: init.method === 'HEAD' ? 405 : 206, headers: { 'Content-Range': 'bytes 0-0/7777', 'Content-Type': 'video/mp4' } })));
    vi.stubGlobal('fetch', fetched);
    const { results } = await ask({ action: 'probe', tabId: tab.id, items: [
      { key: 'gone', url: 'https://cdn.test/gone.mp4', format: 'mp4' },
      { key: 'refused', url: 'https://cdn.test/refused.mp4', format: 'mp4' },
    ] }, tab);
    expect(results.map((result) => result.key)).toEqual(['refused']);
    expect(results[0]).toMatchObject({ size: 7777 });
    expect(fetched.mock.calls.filter(([url]) => url.includes('gone')).map(([, init = {}]) => init.method || 'GET')).toEqual(['HEAD']);
  });
});

describe('download', () => {
  it('a plain file goes to the browser\'s downloads, in the folder asked, by its name', async () => {
    const { tab } = seed('https://site.test/');
    const answer = await ask({ action: 'download', tabId: tab.id, items: [{ url: 'https://cdn.test/a.mp4', name: 'My: clip', extension: 'mp4', format: 'mp4' }], options: { folder: 'Videos/../Clips', conflict: 'overwrite', showWhenDone: true } }, tab);
    expect(answer).toEqual({ ok: true, direct: 1, managed: 0, failed: 0, planned: 0 });
    expect([...chrome._data.downloads.values()]).toEqual([{ url: 'https://cdn.test/a.mp4', filename: 'Videos/Clips/My clip.mp4', conflictAction: 'overwrite', saveAs: false }]);
    expect(chrome.storage.session._data.get(KEY.DOWNLOAD_SHOW)).toEqual([1]);
    chrome.downloads.onChanged._emit({ id: 1, state: { current: 'complete', previous: 'in_progress' } });
    await flush();
    expect(chrome.downloads.show).toHaveBeenCalledWith(1);
    expect(chrome.storage.session._data.get(KEY.DOWNLOAD_SHOW)).toEqual([]);
  });

  it('streams, and files with several connections or a speed limit, go to the download manager page', async () => {
    const { tab } = seed('https://site.test/');
    const answer = await ask({ action: 'download', tabId: tab.id, items: [
      { url: 'https://cdn.test/master.m3u8', name: 'Live', extension: 'mp4', format: 'hls', variant: { height: 720 } },
      { url: 'https://cdn.test/b.mp4', name: 'B', extension: 'mp4', format: 'mp4' },
    ], options: { connections: 4, speedLimit: 1000000 } }, tab);
    expect(answer).toMatchObject({ ok: true, direct: 0, managed: 2 });
    const jobs = [...chrome.storage.session._data.entries()].filter(([key]) => key.startsWith(downloadJobKey('')));
    expect(jobs.map(([, job]) => [job.name, job.format, job.connections, job.speedLimit, job.referer])).toEqual([
      ['Live', 'hls', 4, 1000000, 'https://site.test/'], ['B', 'mp4', 4, 1000000, 'https://site.test/'],
    ]);
    expect(jobs[0][1].variant).toEqual({ height: 720, bandwidth: 0 });
    expect(chrome.tabs.create).toHaveBeenCalledWith(expect.objectContaining({ url: chrome.runtime.getURL('markup/download.html'), active: false }));
  });

  it('a file to edit in the Media studio goes to the download manager page, which opens it there', async () => {
    const { tab } = seed('https://site.test/');
    const answer = await ask({ action: 'download', tabId: tab.id, items: [{ url: 'https://cdn.test/c.mp4', name: 'C', extension: 'mp4', format: 'mp4' }], options: { studio: true } }, tab);
    expect(answer).toMatchObject({ ok: true, direct: 0, managed: 1 });
    expect(chrome.downloads.download).not.toHaveBeenCalled();
    const [job] = [...chrome.storage.session._data.entries()].filter(([key]) => key.startsWith(downloadJobKey(''))).map(([, value]) => value);
    expect(job).toMatchObject({ url: 'https://cdn.test/c.mp4', name: 'C', studio: true });
  });

  it('pictures for the image tools go to the download manager page as one group (named after the site), never zipped', async () => {
    const { tab } = seed('https://www.site.test/gallery');
    const items = ['a', 'b'].map((name) => ({ url: `https://cdn.test/${name}.jpg`, name, extension: 'jpg', format: 'jpg', kind: 'image' }));
    const answer = await ask({ action: 'download', tabId: tab.id, items, options: { images: true, zip: true } }, tab);
    expect(answer).toMatchObject({ ok: true, direct: 0, managed: 2 });
    const jobs = [...chrome.storage.session._data.entries()].filter(([key]) => key.startsWith(downloadJobKey(''))).map(([, value]) => value);
    expect(jobs.map((job) => job.zip)).toEqual([undefined, undefined]);
    expect(jobs.map((job) => job.images)).toEqual([expect.objectContaining({ size: 2, site: 'site.test' }), expect.objectContaining({ size: 2, site: 'site.test' })]);
    expect(new Set(jobs.map((job) => job.images.id)).size).toBe(1);
  });

  it('a file its site’s servers want a Referer for goes to the download manager page (the browser’s downloads can’t send one)', async () => {
    const { tab } = seed('https://www.pornhub.com/view_video.php?viewkey=x');
    const headers = { Referer: 'https://www.pornhub.com/', Origin: 'https://www.pornhub.com' };
    const answer = await ask({ action: 'download', tabId: tab.id, items: [{ url: 'https://ev.phncdn.com/v/720P_4000K_1.mp4?hash=a', name: 'Clip', extension: 'mp4', format: 'mp4', headers }] }, tab);
    expect(answer).toMatchObject({ direct: 0, managed: 1 });
    expect(chrome.downloads.download).not.toHaveBeenCalled();
    const [job] = [...chrome.storage.session._data.entries()].filter(([key]) => key.startsWith(downloadJobKey(''))).map(([, value]) => value);
    expect(job).toMatchObject({ url: 'https://ev.phncdn.com/v/720P_4000K_1.mp4?hash=a', headers });
  });

  it('a direct download the server refuses leaves the browser’s list and is taken again by the download manager page, with the page as Referer', async () => {
    const { tab } = seed('https://site.test/watch');
    await ask({ action: 'download', tabId: tab.id, items: [{ url: 'https://cdn.test/a.mp4', name: 'A', extension: 'mp4', format: 'mp4', kind: 'video' }, { url: 'https://cdn.test/b.mp4', name: 'B', extension: 'mp4', format: 'mp4', kind: 'video' }] }, tab);
    expect([...chrome._data.downloads.keys()]).toEqual([1, 2]);
    chrome.downloads.onChanged._emit({ id: 1, state: { current: 'interrupted', previous: 'in_progress' }, error: { current: 'SERVER_BAD_CONTENT' } });
    chrome.downloads.onChanged._emit({ id: 2, state: { current: 'interrupted', previous: 'in_progress' }, error: { current: 'USER_CANCELED' } });
    for (let i = 0; i < 10; i++) await flush();
    expect(chrome.downloads.erase).toHaveBeenCalledTimes(1);
    expect(chrome.downloads.erase).toHaveBeenCalledWith({ id: 1 });
    const jobs = [...chrome.storage.session._data.entries()].filter(([key]) => key.startsWith(downloadJobKey(''))).map(([, value]) => value);
    expect(jobs).toEqual([expect.objectContaining({ url: 'https://cdn.test/a.mp4', name: 'A', extension: 'mp4', kind: 'video', referer: 'https://site.test/watch' })]);
    expect(chrome.tabs.create).toHaveBeenCalledWith(expect.objectContaining({ url: chrome.runtime.getURL('markup/download.html'), active: false }));
    const rules = await chrome.declarativeNetRequest.getSessionRules();
    expect(rules.some((rule) => rule.condition.requestDomains[0] === 'cdn.test' && rule.action.requestHeaders[0].value === 'https://site.test/watch')).toBe(true);
    // (once: the same download failing again isn't taken twice)
    chrome.downloads.onChanged._emit({ id: 1, state: { current: 'interrupted', previous: 'in_progress' }, error: { current: 'SERVER_BAD_CONTENT' } });
    for (let i = 0; i < 10; i++) await flush();
    expect(chrome.downloads.erase).toHaveBeenCalledTimes(1);
    expect(chrome.storage.session._data.get(KEY.DOWNLOAD_DIRECT)).toEqual({});
  });
});

describe('what the list leaves out', () => {
  it('advertising networks’ videos', async () => {
    const { tab } = seed('https://www.pornhub.com/view_video.php?viewkey=x');
    response(tab, 'https://ht-cdn2.adtng.com/a7/creatives/1/1_video.mp4', { 'Content-Type': 'video/mp4', 'Content-Length': '900000' });
    response(tab, 'https://cdn.test/own.mp4', { 'Content-Type': 'video/mp4', 'Content-Length': '900000' });
    scanned([{ url: 'https://ht-cdn.trafficjunky.net/uploaded_content/video/1_video.mp4', kind: 'video' }]);
    await flush();
    expect((await ask({ action: 'find', tabId: tab.id }, tab)).items.map((item) => item.url)).toEqual(['https://cdn.test/own.mp4']);
  });

  it('the generic player reader’s files on the servers of a site with its own reader (links only its player may open, copies)', async () => {
    const { tab } = seed('https://www.pornhub.com/view_video.php?viewkey=x');
    const row = (url, provider) => ({ key: `${provider}:${url}`, url, kind: 'video', format: url.includes('m3u8') ? 'hls' : 'mp4', provider, title: 'Clip', sources: ['site'] });
    chrome.storage.session._data.set(foundMediaKey(tab.id), { page: tab.url, items: [
      row('https://ev.phncdn.com/v/720P_4000K_1.mp4?hash=a', 'pornhub'),
      row('https://hv-h.phncdn.com/hls/v/720P_4000K_1.mp4/master.m3u8?h=b&e=1&f=1', 'player'),
      row('https://ev.phncdn.com/v/240P_1000K_1.mp4?hash=c', 'player'),
      row('https://other-cdn.test/trailer.mp4', 'player'),
    ] });
    const { items } = await ask({ action: 'find', tabId: tab.id, scan: false });
    expect(items.map((item) => item.url)).toEqual(['https://ev.phncdn.com/v/720P_4000K_1.mp4?hash=a', 'https://other-cdn.test/trailer.mp4']);
  });
});

describe('the page’s links, archives, SVGs and icons', () => {
  it('reads every frame once (its links together), the manifest’s icons, and /favicon.ico when the page names none', async () => {
    const { tab } = seed('https://site.test/files');
    chrome.scripting.executeScript.mockResolvedValue([
      { frameId: 0, result: { url: tab.url, top: true, manifest: 'https://site.test/app.webmanifest', icons: [{ url: 'https://site.test/apple.png', rel: 'apple-touch-icon' }],
        links: [{ url: 'https://site.test/a.zip', text: 'Pack' }, { url: 'https://other.test/', text: 'Other' }],
        svgs: [{ source: 'inline', markup: '<svg width="2" height="2"><rect/></svg>', name: 'Box' }] } },
      { frameId: 3, result: { url: 'https://ads.test/', top: false, links: [{ url: 'https://site.test/a.zip#x', text: '' }], icons: [{ url: 'https://ads.test/i.png', rel: 'icon' }] } },
      { frameId: 4, result: 'nonsense' },
    ]);
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      if (url.endsWith('app.webmanifest')) return new Response(JSON.stringify({ icons: [{ src: 'i/512.png', sizes: '512x512', type: 'image/png' }] }));
      if (url.endsWith('favicon.ico')) return new Response(null, { status: 200, headers: { 'Content-Type': 'image/x-icon' } });
      return new Response('', { status: 404 });
    }));
    const answer = await ask({ action: 'resources', tabId: tab.id }, tab);
    expect(chrome.scripting.executeScript).toHaveBeenCalledWith(expect.objectContaining({ target: { tabId: tab.id, allFrames: true } }));
    expect(answer).toMatchObject({ ok: true, blocked: false, truncated: false });
    expect(answer.items.map((item) => [item.kind, item.url])).toEqual([
      ['link', 'https://site.test/a.zip'], ['archive', 'https://site.test/a.zip'], ['link', 'https://other.test/'],
      ['svg', expect.stringMatching(/^data:image\/svg\+xml,/)],
      ['icon', 'https://site.test/apple.png'], ['icon', 'https://site.test/favicon.ico'], ['icon', 'https://site.test/i/512.png'],
    ]);
    expect(answer.items[0].count).toBe(2);
  });

  it('Check: links asked what they are (HEAD), an archive by its Content-Disposition; a picture fetched as a data: URL, not one too large', async () => {
    const { tab } = seed('https://site.test/');
    vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
      if (url.endsWith('/get')) return new Response(null, { status: 200, headers: { 'Content-Length': '4096', 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment; filename="tool.7z"' } });
      if (url.endsWith('/page')) return new Response(null, { status: 200, headers: { 'Content-Length': '300', 'Content-Type': 'text/html' } });
      if (url.endsWith('/icon.png')) return new Response(new Uint8Array([137, 80, 78, 71]), { status: 200, headers: { 'Content-Type': 'image/png' } });
      if (url.endsWith('/huge.png')) return new Response(null, { status: 200, headers: { 'Content-Type': 'image/png', 'Content-Length': String(100 * 1024 * 1024) } });
      return new Response('', { status: init.method === 'HEAD' ? 405 : 404 });
    }));
    const checked = await ask({ action: 'inspect-links', tabId: tab.id, links: [
      { key: 'link:https://site.test/get', url: 'https://site.test/get', name: 'get', text: 'Download' },
      { key: 'link:https://site.test/page', url: 'https://site.test/page', name: 'page' },
      { key: 'link:javascript:x', url: 'javascript:x' },
    ] }, tab);
    expect(checked.results.map((result) => result.key).sort()).toEqual(['link:https://site.test/get', 'link:https://site.test/page']);
    expect(checked.archives).toEqual([expect.objectContaining({ key: 'archive:https://site.test/get', kind: 'archive', format: '7z', name: 'tool', size: 4096 })]);
    expect(await ask({ action: 'fetch-image', tabId: tab.id, url: 'https://site.test/icon.png' }, tab)).toEqual({ ok: true, type: 'image/png', data: 'data:image/png;base64,iVBORw==' });
    expect(await ask({ action: 'fetch-image', tabId: tab.id, url: 'https://site.test/huge.png' }, tab)).toEqual({ ok: false, tooLarge: true });
    expect(await ask({ action: 'fetch-image', tabId: tab.id, url: 'file:///C:/x.png' }, tab)).toEqual({ ok: false });
  });

  it('a ZIP of the page’s files is named after its site, its title and the day', async () => {
    const { tab } = seed('https://www.site.test/gallery');
    tab.title = 'Holiday';
    const answer = await ask({ action: 'download', tabId: tab.id, items: [
      { url: 'https://site.test/a.zip', name: 'a', extension: 'zip', kind: 'archive', format: 'zip' },
      { url: 'data:image/svg+xml,%3Csvg%2F%3E', name: 'Box', extension: 'svg', kind: 'svg', format: 'svg' },
    ], options: { zip: true } }, tab);
    expect(answer.ok).toBe(true);
    const jobs = [...chrome.storage.session._data.entries()].filter(([name]) => name.startsWith(downloadJobKey(''))).map(([, job]) => job);
    expect(jobs.map((job) => [job.kind, job.extension])).toEqual([['file', 'zip'], ['image', 'svg']]);
    expect(jobs[0].zip.name).toMatch(/^site\.test - Holiday - \d{4}-\d\d-\d\d$/);
  });
});

describe('the browser’s right-click menus', () => {
  const toasts = () => chrome.tabs.sendMessage.mock.calls.filter(([, message]) => message.type === MESSAGE.PAGE_TOAST).map(([, message]) => message.text);
  async function click(menuItemId, tab, info = {}) {
    chrome.contextMenus.onClicked._emit({ menuItemId, ...info }, structuredClone(tab));
    await vi.advanceTimersByTimeAsync(3000);
    await flush(20);
  }
  const sized = () => vi.stubGlobal('fetch', vi.fn(async (url) => new Response(null, { status: 200, headers: { 'Content-Length': url.includes('720') ? '9000000' : '3000000', 'Content-Type': 'video/mp4' } })));

  it('Media downloader ▸ Download the best video: the best the page has (its sizes asked first), downloaded without the list, said on the page', async () => {
    const { tab } = seed('https://site.test/watch');
    sized();
    scanned([
      { url: 'https://cdn.test/clip-360.mp4', kind: 'video', height: 360, title: 'Clip' },
      { url: 'https://cdn.test/clip-720.mp4', kind: 'video', height: 720, title: 'Clip' },
    ]);
    await click('media:video', tab);
    expect([...chrome._data.downloads.values()].map((download) => download.url)).toEqual(['https://cdn.test/clip-720.mp4']);
    expect(toasts()).toEqual(['Looking for this page’s media…', expect.stringMatching(/^Downloading “.+”$/)]);
  });

  it('...Download the best audio with no sound of its own: the best video’s sound, as M4A (the download page); none at all: said', async () => {
    const { tab } = seed('https://site.test/watch');
    sized();
    scanned([{ url: 'https://cdn.test/clip-720.mp4', kind: 'video', height: 720 }]);
    await click('media:audio', tab);
    const jobs = [...chrome.storage.session._data.entries()].filter(([key]) => key.startsWith(downloadJobKey(''))).map(([, job]) => job);
    expect(jobs.map((job) => [job.url, job.convert, job.extension])).toEqual([['https://cdn.test/clip-720.mp4', 'm4a', 'm4a']]);
    scanned([]);
    await click('media:audio', tab);
    expect(toasts().at(-1)).toBe('No audio found on this page');
  });

  it('...Download all pictures: one ZIP in the download page', async () => {
    const { tab } = seed('https://site.test/gallery');
    scanned([{ url: 'https://cdn.test/a.jpg', kind: 'image' }, { url: 'https://cdn.test/b.png', kind: 'image' }]);
    await click('media:image', tab);
    const jobs = [...chrome.storage.session._data.entries()].filter(([key]) => key.startsWith(downloadJobKey(''))).map(([, job]) => job);
    expect(jobs).toHaveLength(2);
    expect(new Set(jobs.map((job) => job.zip.id)).size).toBe(1);
    expect(toasts().at(-1)).toBe('Downloading 2 pictures in a ZIP');
  });

  it('Download this video: its source as it is; one the page makes itself (blob:) opens the downloader on videos', async () => {
    const { tab } = seed('https://site.test/watch');
    await click('media-video', tab, { srcUrl: 'https://cdn.test/movie.webm', mediaType: 'video' });
    expect([...chrome._data.downloads.values()].map((download) => download.url)).toEqual(['https://cdn.test/movie.webm']);
    expect(toasts()).toEqual(['Downloading 1 file']);
    await click('media-audio', tab, { srcUrl: 'blob:https://site.test/1234', mediaType: 'audio' });
    expect(launch().context).toMatchObject({ sourceTab: tab.id, show: 'downloads:audio' });
  });

  it('Show this page’s media, the toolbar button’s Media downloader and Find media at this link: the downloader in the switcher', async () => {
    const { tab } = seed('https://site.test/');
    await click('media:show', tab);
    expect(launch().context).toMatchObject({ sourceTab: tab.id, show: 'downloads' });
    await vi.advanceTimersByTimeAsync(2000);
    await click('link-media', tab, { linkUrl: 'https://video.test/watch?v=1' });
    expect(launch().context).toMatchObject({ show: 'downloads:link:https://video.test/watch?v=1' });
    await vi.advanceTimersByTimeAsync(2000);
    await click('downloader', tab);
    expect(launch().context).toMatchObject({ show: 'downloads' });
  });
});

describe('deep search', () => {
  it('reloads the tab, puts the hook in as each page of the site starts, and takes its reports only while on', async () => {
    const { tab } = seed('https://site.test/watch');
    await ask({ action: 'search', mode: 'deep', tabId: tab.id }, tab);
    expect(chrome.tabs.reload).toHaveBeenCalledWith(tab.id);
    chrome.tabs.onUpdated._emit(tab.id, { status: 'loading' }, { ...tab, status: 'loading' });
    await flush();
    expect(chrome.scripting.executeScript).toHaveBeenCalledWith(expect.objectContaining({ world: 'MAIN', injectImmediately: true, args: [expect.objectContaining({ record: false })] }));
    send({ type: MESSAGE.MEDIA_FOUND, report: JSON.stringify({ urls: ['https://cdn.test/hidden.mp4', 'javascript:x'], streams: { 'https://cdn.test/s/index': 'hls' } }) }, fromPage(tab));
    await flush();
    const { items, search } = await ask({ action: 'find', tabId: tab.id, scan: false });
    expect(search).toEqual({ deep: true, record: false });
    expect(items.map((item) => [item.url, item.format])).toEqual([['https://cdn.test/hidden.mp4', 'mp4'], ['https://cdn.test/s/index', 'hls']]);
    await ask({ action: 'search', mode: 'stop', tabId: tab.id }, tab);
    send({ type: MESSAGE.MEDIA_FOUND, report: JSON.stringify({ urls: ['https://cdn.test/later.mp4'] }) }, fromPage(tab));
    await flush();
    expect((await ask({ action: 'find', tabId: tab.id, scan: false })).items).toHaveLength(2);
  });

  it('a report from a tab without deep search is ignored; leaving the site turns it off', async () => {
    const { tab } = seed('https://site.test/');
    send({ type: MESSAGE.MEDIA_FOUND, report: JSON.stringify({ urls: ['https://cdn.test/a.mp4'] }) }, fromPage(tab));
    await flush();
    expect((await ask({ action: 'find', tabId: tab.id, scan: false })).items).toEqual([]);
    await ask({ action: 'search', mode: 'record', tabId: tab.id }, tab);
    chrome.tabs.onUpdated._emit(tab.id, { status: 'loading' }, { ...tab, url: 'https://elsewhere.test/', status: 'loading' });
    await flush();
    expect(chrome.storage.session._data.get(KEY.MEDIA_SEARCH)).toEqual({});
  });
});

describe('copy protection, stream tracks, live recordings and subtitles', () => {
  const LIVE = '#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXT-X-MEDIA-SEQUENCE:7\n#EXTINF:4,\n7.ts\n#EXTINF:4,\n8.ts\n';
  const MASTER = '#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="English",LANGUAGE="en",DEFAULT=YES,URI="en.m3u8"\n#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="s",NAME="Deutsch",LANGUAGE="de",URI="de.m3u8"\n'
    + '#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=640x360,CODECS="avc1.4d401e,mp4a.40.2",AUDIO="a",SUBTITLES="s"\nlow.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=4000000,RESOLUTION=1920x1080,CODECS="avc1.640028,mp4a.40.2",AUDIO="a",SUBTITLES="s"\nhigh.m3u8\n';
  const serve = (files) => vi.stubGlobal('fetch', vi.fn(async (url) => {
    if (String(url).startsWith('data:')) return new Response(decodeURIComponent(String(url).split(',').slice(1).join(',')));
    const name = String(url).split('/').pop();
    return files[name] === undefined ? new Response('', { status: 404 }) : new Response(files[name]);
  }));

  it('what the page’s own player says: the copy protection it was given and the subtitles it showed, checked', async () => {
    const { tab } = seed('https://site.test/watch');
    const page = (report) => send({ type: MESSAGE.MEDIA_PAGE, report: typeof report === 'string' ? report : JSON.stringify(report) }, fromPage(tab));
    page({ v: 6, drm: ['com.widevine.alpha', 'com.example.unknown', 42] });
    page({ v: 6, cues: [{ id: 't1', language: 'en', label: 'English', kind: 'subtitles', text: 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHello\n' }, { id: 'bad', text: 'not subtitles' }] });
    page('{not json');
    await flush();
    const answer = await ask({ action: 'find', tabId: tab.id, scan: false });
    expect(answer.keySystems).toEqual(['widevine']);
    const subtitles = answer.items.filter((item) => item.kind === 'subtitle');
    expect(subtitles).toHaveLength(1);
    expect(subtitles[0]).toMatchObject({ language: 'en', label: 'English', format: 'vtt', cues: true });
    expect(subtitles[0].url).toMatch(/^data:text\/vtt;charset=utf-8,WEBVTT/);
  });

  it('a stream’s probe names the copy protection its playlist asks for', async () => {
    const { tab } = seed('https://site.test/');
    serve({ 'drm.m3u8': '#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://key",KEYFORMAT="com.apple.streamingkeydelivery"\n#EXTINF:4,\na.ts\n#EXT-X-ENDLIST\n' });
    const { results } = await ask({ action: 'probe', tabId: tab.id, items: [{ key: 'd', url: 'https://cdn.test/drm.m3u8', format: 'hls' }] }, tab);
    expect(results[0]).toMatchObject({ protected: true, drm: ['fairplay'] });
  });

  it('a stream’s tracks for the picker', async () => {
    const { tab } = seed('https://site.test/');
    serve({ 'master.m3u8': MASTER, 'high.m3u8': LIVE });
    const answer = await ask({ action: 'tracks', tabId: tab.id, url: 'https://cdn.test/master.m3u8' }, tab);
    expect(answer.ok).toBe(true);
    expect(answer.model).toMatchObject({ format: 'hls', live: true, drm: [] });
    expect(answer.model.videos.map((video) => video.height)).toEqual([1080, 360]);
    expect(answer.model.audios.map((audio) => audio.language)).toEqual(['en']);
    expect(answer.model.subtitles.map((track) => track.language)).toEqual(['de']);
  });

  it('records a live stream (its picture and its sound), not a finished or protected one', async () => {
    const { tab } = seed('https://site.test/live');
    serve({ 'master.m3u8': MASTER, 'high.m3u8': LIVE, 'vod.m3u8': `${LIVE}#EXT-X-ENDLIST\n`, 'locked.m3u8': `#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES,KEYFORMAT="urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed"\n${LIVE.slice(8)}` });
    chrome.runtime.sendMessage = vi.fn(async () => ({ ok: true }));
    const answer = await ask({ action: 'record', tabId: tab.id, url: 'https://cdn.test/master.m3u8', start: 'rewind', minutes: 30, megabytes: 2000 }, tab);
    expect(answer.ok).toBe(true);
    const [job] = chrome.storage.local._data.get(KEY.RECORDINGS);
    expect(job).toMatchObject({ id: answer.id, format: 'hls', state: 'recording', start: 'rewind', limits: { seconds: 1800, bytes: 2_000_000_000 }, tabId: tab.id });
    expect(job.tracks).toEqual([
      { url: 'https://cdn.test/high.m3u8', kind: 'video', language: '', name: '' },
      { url: 'https://cdn.test/en.m3u8', kind: 'audio', language: 'en', name: 'English' },
    ]);
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(expect.objectContaining({ type: MESSAGE.RECORD_HOST, command: 'start' }));
    expect(await ask({ action: 'record', tabId: tab.id, url: 'https://cdn.test/vod.m3u8' }, tab)).toEqual({ ok: false, error: 'not live' });
    expect(await ask({ action: 'record', tabId: tab.id, url: 'https://cdn.test/locked.m3u8' }, tab)).toEqual({ ok: false, error: 'drm', drm: ['widevine'] });
  });

  it('saves subtitles as SRT, moved by the shift asked for; a stream’s parts joined', async () => {
    const { tab } = seed('https://site.test/');
    serve({
      'en.vtt': 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n<b>Hello</b>\n',
      'de.m3u8': '#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\n0.vtt\n#EXTINF:4,\n1.vtt\n#EXT-X-ENDLIST\n',
      '0.vtt': 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nEins\n', '1.vtt': 'WEBVTT\n\n00:00:05.000 --> 00:00:06.000\nZwei\n',
    });
    const answer = await ask({ action: 'subtitle', tabId: tab.id, url: 'https://cdn.test/en.vtt', to: 'srt', shift: 500, keepStyling: false, name: 'Clip.en' }, tab);
    expect(answer.ok).toBe(true);
    const [first] = chrome.downloads.download.mock.calls.at(-1);
    expect(first.filename).toBe('Clip.en.srt');
    expect(decodeURIComponent(first.url.split(',').slice(1).join(','))).toBe('1\n00:00:01,500 --> 00:00:02,500\nHello\n');
    await ask({ action: 'subtitle', tabId: tab.id, track: { url: 'https://cdn.test/de.m3u8', id: 's0', segmented: true }, streamUrl: 'https://cdn.test/master.m3u8', format: 'hls', to: 'vtt', name: 'Clip.de' }, tab);
    const [second] = chrome.downloads.download.mock.calls.at(-1);
    expect(second.filename).toBe('Clip.de.vtt');
    expect(decodeURIComponent(second.url.split(',').slice(1).join(','))).toBe('WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nEins\n\n00:00:05.000 --> 00:00:06.000\nZwei\n');
  });
});
