import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { JSDOM } from 'jsdom';
import { pageHints, targetsOf, resolveTarget, xhamsterDecipher, kvsLicenseToken, kvsRealUrl, epornerHash } from '../../utils/adult-sites.js';
import { siteItem } from '../../utils/media-sites.js';

const fixtureText = (name) => readFileSync(resolve(process.cwd(), 'tests/fixtures/adult-sites', name), 'utf8');

function answer(body, { status = 200 } = {}) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return { ok: status >= 200 && status < 300, status, text: async () => text };
}

/** A fetch answering by the first route whose pattern the address matches (404 for none); its calls kept. */
function fakeFetch(routes) {
  const calls = [];
  const fetchImplementation = vi.fn(async (url, init = {}) => {
    calls.push({ url, init });
    const route = routes.find(([pattern]) => pattern.test(url));
    if (!route) return answer('', { status: 404 });
    const reply = route[1];
    return typeof reply === 'function' ? reply(url, init) : answer(reply);
  });
  return Object.assign(fetchImplementation, { calls });
}

async function resolvePage(pageUrl, routes, { frameUrls = [], hints = [], pageFetch, contextUrl = 'https://example.com/' } = {}) {
  const [target] = targetsOf({ pageUrl, frameUrls, hints });
  const fetch = fakeFetch(routes);
  const result = await resolveTarget(target, { fetch, pageFetch, pageUrl: contextUrl });
  return { target, fetch, ...result };
}

/** The rows as [key, format, url] (the main file of each). */
const rowsOf = (items) => items.map((item) => [item.key, item.format, item.url]);
const variantsOf = (item) => (item.variants || []).map((variant) => [variant.format, variant.codec, variant.url]);

const KVS_PAGE = 'https://www.kvs-example.test/videos/105/fake-clip/';
const KVS_SCRAMBLED = 'function/0/https://www.kvs-example.test/get_file/1/0123456789abcdef0123456789abcdefxyz/105000/105/105.mp4/?br=1200';
const kvsHint = (fields = {}) => ({
  provider: 'kvs', id: '105', title: 'Fake KVS clip', thumbnail: '/contents/videos_screenshots/0/105/preview.jpg', license: '$603825119617271', frameUrl: KVS_PAGE,
  sources: [
    { name: 'video_url', url: KVS_SCRAMBLED, label: '360p' },
    { name: 'video_alt_url', url: 'function/0/https://www.kvs-example.test/get_file/1/0123456789abcdef0123456789abcdefxyz/105000/105/105_720p.mp4/', label: '720p HD' },
    { name: 'video_alt_url2', url: 'https://www.kvs-example.test/get_file/1/plainhash/105000/105/105_1080p.mp4/', label: '' },
  ],
  ...fields,
});

// ------------------------------------------------------------------------------------------------- the ciphers
describe('ciphers ported from yt-dlp', () => {
  it('deciphers xHamster’s addresses with each of its 7 generators', () => {
    const ciphertexts = [
      '013930000029b67214d998cb3043eb4cf44f09a3f1bbd3d73c', '02faedf0ff10b58b7216463d8d5035f182ee48c0ee24bb6ac0', '032a0000007d405db9b58859d8b05e1af92bc92da0b630a0b7',
      '04e807000057276ff1261a325588fcf9d8ddcbb978fda63f16', '05ffffffff4941b2f450dd8e653d2210d5041dce622387bafb', '0631de0b00ca62bbbb62e45ba42bd825f338354c2d4be5574b',
      '07697a00003932b7b5949c23be7e19dd991b350c5a560828c2',
    ];
    expect(ciphertexts.map(xhamsterDecipher)).toEqual([1, 2, 3, 4, 5, 6, 7].map((algorithm) => `media/a${algorithm}/021/618/011`));
  });

  it('deciphers nothing it doesn’t know', () => {
    expect(xhamsterDecipher('083930000029b67214d998cb3043eb4cf44f09a3f1bbd3d73c')).toBe('');
    expect(xhamsterDecipher('0139300000')).toBe('');
    expect(xhamsterDecipher('013930000029b')).toBe('');
    expect(xhamsterDecipher(null)).toBe('');
  });

  it('makes KVS’s license token like yt-dlp', () => {
    expect(kvsLicenseToken('$535555512345678')).toEqual([6, 4, 6, 6, 9, 1, 1, 1, 9, 9, 9, 9, 3, 3, 3, 3, 8, 8, 8, 4, 4, 4, 0, 1, 9, 5, 6, 7, 0, 1, 2, 3]);
    expect(kvsLicenseToken('$603825119617271')).toEqual([7, 1, 4, 9, 6, 9, 4, 8, 0, 5, 9, 2, 8, 2, 5, 1, 8, 1, 7, 7, 5, 1, 1, 9, 0, 0, 8, 5, 7, 5, 2, 7]);
    expect(kvsLicenseToken('$427813116547890')).toEqual([5, 3, 8, 9, 2, 7, 8, 1, 1, 2, 5, 7, 7, 0, 2, 0, 4, 6, 4, 4, 6, 4, 4, 9, 7, 7, 2, 1, 9, 4, 3, 2]);
    expect(kvsLicenseToken('')).toEqual([]);
    expect(kvsLicenseToken('$abc')).toEqual([]);
  });

  it('puts the hash of KVS’s function/0/ addresses back in order like yt-dlp', () => {
    const real = (hash) => `https://www.kvs-example.test/get_file/1/${hash}xyz/105000/105/105.mp4/?br=1200`;
    expect(kvsRealUrl(KVS_SCRAMBLED, '$535555512345678')).toBe(real('91167b42c0dd4fa6cfb3389807e5ae52'));
    expect(kvsRealUrl(KVS_SCRAMBLED, '$603825119617271')).toBe(real('fbc523914cb457a03891f672e08daed6'));
    expect(kvsRealUrl(KVS_SCRAMBLED, '$427813116547890')).toBe(real('8af2f318977cba00e5b629dec54d4631'));
  });

  it('leaves KVS’s plain addresses alone and gives up on what it can’t unscramble', () => {
    expect(kvsRealUrl('https://www.kvs-example.test/get_file/1/abc/1.mp4/', '$603825119617271')).toBe('https://www.kvs-example.test/get_file/1/abc/1.mp4/');
    expect(kvsRealUrl(KVS_SCRAMBLED, '')).toBe('');
    expect(kvsRealUrl('function/0/https://www.kvs-example.test/get_file/1/short/1.mp4/', '$603825119617271')).toBe('');
  });

  it('makes Eporner’s hash like yt-dlp', () => {
    expect(epornerHash('0f1e2d3c4b5a69788796a5b4c3d2e1f0')).toBe('470apokwojnc11mcsl01ic11io');
    expect(epornerHash('00000000ffffffff0000000a12345678')).toBe('01z141z3a51u7i0');
    expect(epornerHash('nothex')).toBe('');
  });
});

// ------------------------------------------------------------------------------------------------- targets
describe('targetsOf', () => {
  const targetOf = (pageUrl) => targetsOf({ pageUrl })[0];

  it.each([
    ['https://www.pornhub.com/view_video.php?viewkey=ph5a9634c9a1e21', 'pornhub', 'ph5a9634c9a1e21', 'https://www.pornhub.com/view_video.php?viewkey=ph5a9634c9a1e21'],
    ['https://de.pornhub.com/view_video.php?viewkey=648719015', 'pornhub', '648719015', 'https://de.pornhub.com/view_video.php?viewkey=648719015'],
    ['https://www.pornhubpremium.com/view_video.php?viewkey=ph5f75b0f4b18e3', 'pornhub', 'ph5f75b0f4b18e3', 'https://www.pornhubpremium.com/view_video.php?viewkey=ph5f75b0f4b18e3'],
    ['https://www.pornhub.org/view_video.php?viewkey=203640933', 'pornhub', '203640933', 'https://www.pornhub.org/view_video.php?viewkey=203640933'],
    ['https://www.pornhub.com/video/show?viewkey=648719015', 'pornhub', '648719015', 'https://www.pornhub.com/view_video.php?viewkey=648719015'],
    ['https://www.pornhub.com/embed/ph5a9634c9a1e21', 'pornhub', 'ph5a9634c9a1e21', 'https://www.pornhub.com/view_video.php?viewkey=ph5a9634c9a1e21'],
    ['https://www.thumbzilla.com/video/ph56c6114abd99a/horny-girlfriend-sex', 'pornhub', 'ph56c6114abd99a', 'https://www.pornhub.com/view_video.php?viewkey=ph56c6114abd99a'],
    ['https://www.youporn.com/watch/505835/sex-ed-is-it-safe-to-masturbate-daily/', 'youporn', '505835', 'https://www.youporn.com/watch/505835'],
    ['https://www.youporn.com/embed/505835', 'youporn', '505835', 'https://www.youporn.com/watch/505835'],
    ['https://www.redtube.com/38864951', 'redtube', '38864951', 'https://www.redtube.com/38864951'],
    ['https://www.redtube.com.br/66418', 'redtube', '66418', 'https://www.redtube.com/66418'],
    ['https://embed.redtube.com/?bgcolor=000000&id=1443286', 'redtube', '1443286', 'https://www.redtube.com/1443286'],
    ['https://www.tube8.com/porn-video/189530841/', 'tube8', '189530841', 'https://www.tube8.com/porn-video/189530841/'],
    ['https://www.tube8.com/embed/teen/teen-hot/189530841/', 'tube8', '189530841', 'https://www.tube8.com/embed/teen/teen-hot/189530841/'],
    ['https://www.xvideos.com/video4588838/motorcycle_guy_cucks_influencer_steals_his_gf', 'xvideos', '4588838', 'https://www.xvideos.com/video4588838/motorcycle_guy_cucks_influencer_steals_his_gf'],
    ['https://www.xvideos.com/video.ucuvbkfda4e/a_beautiful_red-haired_stranger', 'xvideos', 'ucuvbkfda4e', 'https://www.xvideos.com/video.ucuvbkfda4e/a_beautiful_red-haired_stranger'],
    ['https://fr.xvideos.com/video4588838/', 'xvideos', '4588838', 'https://fr.xvideos.com/video4588838/'],
    ['https://www.xvideos.com/embedframe/4588838', 'xvideos', '4588838', 'https://www.xvideos.com/video4588838/_'],
    ['https://flashservice.xvideos.com/embedframe/ucuvbkfda4e', 'xvideos', 'ucuvbkfda4e', 'https://www.xvideos.com/video.ucuvbkfda4e/_'],
    ['https://www.xnxx.com/video-55awb78/skyrim_test_video', 'xnxx', '55awb78', 'https://www.xnxx.com/video-55awb78/skyrim_test_video'],
    ['https://xhamster.com/videos/femaleagent-shy-beauty-takes-the-bait-1509445', 'xhamster', '1509445', 'https://xhamster.com/videos/femaleagent-shy-beauty-takes-the-bait-1509445'],
    ['https://xhamster.com/videos/skinny-girl-xhAbC12', 'xhamster', 'xhAbC12', 'https://xhamster.com/videos/skinny-girl-xhAbC12'],
    ['https://m.xhamster.com/videos/skinny-girl-xhAbC12', 'xhamster', 'xhAbC12', 'https://xhamster.com/videos/skinny-girl-xhAbC12'],
    ['https://xhamster.com/movies/1509445/femaleagent_shy_beauty_takes_the_bait.html', 'xhamster', '1509445', 'https://xhamster.com/movies/1509445/femaleagent_shy_beauty_takes_the_bait.html'],
    ['https://xhamster19.com/videos/skinny-girl-xhAbC12', 'xhamster', 'xhAbC12', 'https://xhamster19.com/videos/skinny-girl-xhAbC12'],
    ['https://xhday.com/videos/skinny-girl-xhAbC12', 'xhamster', 'xhAbC12', 'https://xhday.com/videos/skinny-girl-xhAbC12'],
    ['https://xhamster.com/xembed.php?video=3328539', 'xhamster', '3328539', 'https://xhamster.com/xembed.php?video=3328539'],
    ['https://spankbang.com/56b3d/video/the+slut+maker+hmv', 'spankbang', '56b3d', 'https://spankbang.com/56b3d/video/the+slut+maker+hmv'],
    ['https://spankbang.com/56b3d/embed/', 'spankbang', '56b3d', 'https://spankbang.com/56b3d/video/'],
    ['https://m.spankbang.com/3vvn/play/fantasy+solo/480p/', 'spankbang', '3vvn', 'https://m.spankbang.com/3vvn/play/fantasy+solo/480p/'],
    ['https://spankbang.com/ug0k-7i8ep2/playlist/mature+anal', 'spankbang', '7i8ep2', 'https://spankbang.com/ug0k-7i8ep2/playlist/mature+anal'],
    ['https://www.eporner.com/video-qlDUmNsj6VS/one-of-the-greats/', 'eporner', 'qlDUmNsj6VS', 'https://www.eporner.com/video-qlDUmNsj6VS/one-of-the-greats/'],
    ['https://www.eporner.com/hd-porn/3YRUtzMcWn0/Star-Wars-XXX-Parody/', 'eporner', '3YRUtzMcWn0', 'https://www.eporner.com/hd-porn/3YRUtzMcWn0/Star-Wars-XXX-Parody/'],
    ['https://www.eporner.com/embed/3YRUtzMcWn0', 'eporner', '3YRUtzMcWn0', 'https://www.eporner.com/embed/3YRUtzMcWn0'],
    ['https://www.youjizz.com/videos/zeichentrick-1-2189178.html', 'youjizz', '2189178', 'https://www.youjizz.com/videos/zeichentrick-1-2189178.html'],
    ['https://www.youjizz.com/videos/embed/31991001', 'youjizz', '31991001', 'https://www.youjizz.com/videos/embed/31991001'],
  ])('reads %s', (pageUrl, provider, id, url) => {
    expect(targetOf(pageUrl)).toEqual({ provider, id, url, frameUrl: pageUrl });
  });

  it.each([
    'https://www.pornhub.com/', 'https://www.pornhub.com/video?o=mv', 'https://www.pornhub.com/view_video.php', 'https://pornhub.com.example.com/view_video.php?viewkey=abc',
    'https://example.com/www.pornhub.com/embed/abc', 'https://www.youporn.com/watch/abc/', 'https://www.redtube.com/redtube/teens', 'https://www.xvideos.com/videos-i-like',
    'https://www.xvideos.com/tags/anal', 'https://www.xnxx.com/search/test', 'https://xhamster.com/channels/fake', 'https://notxhamster.com/videos/a-1', 'https://spankbang.com/',
    'https://www.eporner.com/cat/hd-1080p/', 'https://www.youjizz.com/', 'https://www.youtube.com/watch?v=abc', 'ftp://www.pornhub.com/embed/abc', 'not a url',
  ])('ignores %s', (pageUrl) => {
    expect(targetsOf({ pageUrl })).toEqual([]);
  });

  it('finds embeds in frames, once each', () => {
    const targets = targetsOf({
      pageUrl: 'https://blog.example.com/post',
      frameUrls: ['https://www.pornhub.com/embed/ph1', 'https://www.xvideos.com/embedframe/77', 'https://www.pornhub.com/embed/ph1', 'https://ads.example.com/'],
    });
    expect(targets.map((target) => `${target.provider}:${target.id}`)).toEqual(['pornhub:ph1', 'xvideos:77']);
  });

  it('attaches a frame’s hints to the video its address names', () => {
    const hint = { provider: 'pornhub', title: 'Clip', definitions: [], frameUrl: 'https://www.pornhub.com/embed/ph1' };
    const [target] = targetsOf({ pageUrl: 'https://blog.example.com/', frameUrls: [hint.frameUrl], hints: [hint] });
    expect(target).toEqual({
      provider: 'pornhub', id: 'ph1', url: 'https://www.pornhub.com/view_video.php?viewkey=ph1', frameUrl: hint.frameUrl, hint: { title: 'Clip', definitions: [] },
    });
  });

  it('uses the page’s address for hints without a frame, and drops hints of another site', () => {
    const pageUrl = 'https://www.xvideos.com/video123/x';
    expect(targetsOf({ pageUrl, hints: [{ provider: 'xvideos', hls: 'https://hls.test/a.m3u8' }] })[0].hint).toEqual({ hls: 'https://hls.test/a.m3u8' });
    expect(targetsOf({ pageUrl: 'https://example.com/', hints: [{ provider: 'xvideos', hls: 'https://hls.test/a.m3u8' }] })).toEqual([]);
    expect(targetsOf({ pageUrl, hints: [{ provider: 'pornhub', definitions: [] }] })[0].hint).toBeUndefined();
  });

  it('makes a KVS player’s hint a target on any site', () => {
    const [target] = targetsOf({ pageUrl: 'https://example.com/', hints: [kvsHint()] });
    expect(target).toMatchObject({ provider: 'kvs', id: 'www.kvs-example.test:105', url: KVS_PAGE, frameUrl: KVS_PAGE });
    expect(target.hint.license).toBe('$603825119617271');
    expect(targetsOf({ pageUrl: 'https://example.com/', hints: [kvsHint({ id: 'abc' }), kvsHint({ sources: null }), null, 'text'] })).toEqual([]);
  });

  it('keeps at most 20 targets', () => {
    const frameUrls = Array.from({ length: 30 }, (_, i) => `https://www.pornhub.com/embed/ph${i}`);
    expect(targetsOf({ pageUrl: 'https://example.com/', frameUrls })).toHaveLength(20);
  });
});

// ------------------------------------------------------------------------------------------------- resolving
describe('resolveTarget: Pornhub, YouPorn, RedTube, Tube8', () => {
  const PAGE = 'https://www.pornhub.com/view_video.php?viewkey=ph0fake1234';

  it('reads Pornhub’s mediaDefinitions and its get_media list from the page', async () => {
    const { fetch, items } = await resolvePage(PAGE, [
      [/view_video\.php/, fixtureText('pornhub-page.html')],
      [/\/video\/get_media\?/, fixtureText('pornhub-get-media.json')],
    ]);
    expect(rowsOf(items)).toEqual([
      ['pornhub:ph0fake1234:720p', 'mp4', 'https://ev.phncdn.test/videos/202401/01/901234/720P_4000K_901234.mp4?validfrom=1&validto=2&rate=50000k&burst=50000k&ip=1.2.3.4&ipa=1&hash=a'],
      ['pornhub:ph0fake1234:480p', 'mp4', 'https://ev.phncdn.test/videos/202401/01/901234/480P_2000K_901234.mp4?validfrom=1&validto=2&hash=b'],
      ['pornhub:ph0fake1234:subtitle:en', 'srt', 'https://www.pornhub.com/video/caption?id=901234&caption_type=1'],
    ]);
    expect(items[0]).toMatchObject({
      provider: 'pornhub', kind: 'video', title: 'Fake clip & café', thumbnail: 'https://ei.phncdn.test/videos/thumb.jpg', duration: 125, height: 720, quality: '720p',
      size: 48123456, codec: 'h264', headers: { Referer: 'https://www.pornhub.com/', Origin: 'https://www.pornhub.com' }, sources: ['site'],
    });
    expect(variantsOf(items[0]).map(([format]) => format)).toEqual(['mp4', 'hls']);
    expect(items[2]).toMatchObject({ kind: 'subtitle', title: 'Fake clip & café (English)', quality: 'en' });
    expect(fetch.calls.map((call) => call.init.credentials)).toEqual(['include', 'include']);
  });

  it('asks from inside the tab when the tab is on Pornhub, and from the background when that fails', async () => {
    const pageFetch = vi.fn(async (url) => (/get_media/.test(url) ? { ok: false, status: 403, text: '' } : { ok: true, status: 200, text: fixtureText('pornhub-page.html') }));
    const { fetch, items } = await resolvePage(PAGE, [[/\/video\/get_media\?/, fixtureText('pornhub-get-media.json')]], { pageFetch, contextUrl: PAGE });
    expect(pageFetch.mock.calls.map(([url, init]) => [url.split('?')[0], init.frameUrl])).toEqual([
      ['https://www.pornhub.com/view_video.php', PAGE], ['https://www.pornhub.com/video/get_media', PAGE],
    ]);
    expect(fetch.calls.map((call) => call.url.split('?')[0])).toEqual(['https://www.pornhub.com/video/get_media']);
    expect(items).toHaveLength(3);
  });

  it('uses the definitions the page gave without reading the page again', async () => {
    const hint = {
      provider: 'pornhub', title: 'From the page', thumbnail: 'https://ei.phncdn.test/1.jpg', duration: 60, subtitle: '', frameUrl: PAGE,
      definitions: [{ format: 'hls', videoUrl: 'https://hv-h.phncdn.test/hls/1080P_8000K_1.mp4/master.m3u8', quality: '1080', height: 1080, videoSize: 0 }],
    };
    const { fetch, items } = await resolvePage(PAGE, [], { hints: [hint] });
    expect(fetch).not.toHaveBeenCalled();
    expect(rowsOf(items)).toEqual([['pornhub:ph0fake1234:1080p', 'hls', 'https://hv-h.phncdn.test/hls/1080P_8000K_1.mp4/master.m3u8']]);
    expect(items[0]).toMatchObject({ title: 'From the page', duration: 60 });
  });

  it('reads Pornhub’s older media_ / qualityItems_ variables', async () => {
    const html = `<meta property="og:title" content="Old clip"><script>var qualityItems_1 = '[{"url":"https://ev.phncdn.test/1080P_8000K_1.mp4"}]';var media_0=/*x*/"https://ev.phncdn.test/720P"+"_4000K_1.mp4";</script>`;
    const { items } = await resolvePage(PAGE, [[/view_video/, html]]);
    expect(rowsOf(items)).toEqual([
      ['pornhub:ph0fake1234:1080p', 'mp4', 'https://ev.phncdn.test/1080P_8000K_1.mp4'],
      ['pornhub:ph0fake1234:720p', 'mp4', 'https://ev.phncdn.test/720P_4000K_1.mp4'],
    ]);
  });

  it('reads YouPorn’s playervars and its mp4 and hls lists', async () => {
    const { items } = await resolvePage('https://www.youporn.com/watch/505835/fake/', [
      [/\/watch\/505835$/, fixtureText('youporn-page.html')],
      [/\/media\/hls\//, [
        { defaultQuality: true, format: 'hls', videoUrl: 'https://cdn.ypncdn.test/720p/master.m3u8', quality: '720' },
        { defaultQuality: '720', format: 'hls', videoUrl: 'https://cdn.ypncdn.test/multi/master.m3u8', quality: ['720', '480'] },
      ]],
      [/\/media\/mp4\//, [
        { format: 'mp4', videoUrl: 'https://cdn.ypncdn.test/720p.mp4', quality: '720', videoSize: 1000 },
        { format: 'mp4', videoUrl: 'https://cdn.ypncdn.test/480p.mp4', quality: '480' },
      ]],
    ]);
    expect(rowsOf(items)).toEqual([
      ['youporn:505835:720p', 'mp4', 'https://cdn.ypncdn.test/720p.mp4'],
      ['youporn:505835:480p', 'mp4', 'https://cdn.ypncdn.test/480p.mp4'],
    ]);
    expect(variantsOf(items[0])).toEqual([['mp4', 'h264', 'https://cdn.ypncdn.test/720p.mp4'], ['hls', 'h264', 'https://cdn.ypncdn.test/720p/master.m3u8']]);
    expect(items[0]).toMatchObject({ title: 'Fake YouPorn clip', thumbnail: 'https://fi1.ypncdn.test/videos/fake/original/1.jpg', duration: 300, size: 1000 });
    expect(items[0].headers).toBeUndefined();
  });

  it('reads RedTube’s relative mediaDefinition lists, its master after the qualities', async () => {
    const { fetch, items } = await resolvePage('https://www.redtube.com/123456', [
      [/\/123456$/, fixtureText('redtube-page.html')],
      [/\/media\/hls\?/, [{ format: 'hls', videoUrl: 'https://rt.cdn.test/master.m3u8', quality: ['480', '240'] }]],
      [/\/media\/mp4\?/, [{ format: 'mp4', videoUrl: 'https://rt.cdn.test/240.mp4', quality: '240' }, { format: 'mp4', videoUrl: 'https://rt.cdn.test/480.mp4', quality: '480' }]],
    ]);
    expect(fetch.calls.map((call) => call.url)).toContain('https://www.redtube.com/media/mp4?s=eyJrIjoiciJ9');
    expect(rowsOf(items)).toEqual([
      ['redtube:123456:480p', 'mp4', 'https://rt.cdn.test/480.mp4'],
      ['redtube:123456:240p', 'mp4', 'https://rt.cdn.test/240.mp4'],
      ['redtube:123456:hls', 'hls', 'https://rt.cdn.test/master.m3u8'],
    ]);
    expect(items[0]).toMatchObject({ title: 'Fake RedTube clip', thumbnail: 'https://ci.rdtcdn.test/fake.jpg', duration: 62 });
  });

  it('reads Tube8’s quality_ flashvars, but not encrypted ones', async () => {
    const page = (encrypted) => `<script>var flashvars = {"video_title":"Fake Tube8","image_url":"https://cdn.t8.test/1.jpg","video_duration":"90","quality_720p":"https://cdn.t8.test/720.mp4","quality_480p":"https://cdn.t8.test/480.mp4","encrypted":${encrypted}};</script>`;
    const { items } = await resolvePage('https://www.tube8.com/porn-video/12345678/', [[/tube8/, page(false)]]);
    expect(rowsOf(items)).toEqual([
      ['tube8:12345678:720p', 'mp4', 'https://cdn.t8.test/720.mp4'],
      ['tube8:12345678:480p', 'mp4', 'https://cdn.t8.test/480.mp4'],
    ]);
    expect(items[0]).toMatchObject({ title: 'Fake Tube8', thumbnail: 'https://cdn.t8.test/1.jpg', duration: 90 });
    expect((await resolvePage('https://www.tube8.com/porn-video/12345678/', [[/tube8/, page(true)]])).items).toEqual([]);
  });
});

describe('resolveTarget: XVideos, XNXX', () => {
  it('reads html5player’s calls in the page', async () => {
    const { items } = await resolvePage('https://www.xvideos.com/video12345678/fake_clip', [[/video12345678/, fixtureText('xvideos-page.html')]]);
    expect(rowsOf(items)).toEqual([
      ['xvideos:12345678:hls', 'hls', 'https://hls-cdn77.xvideos-cdn.test/videos/hls/1/2/3/fake/hls.m3u8?e=1700000000&h=hls'],
      ['xvideos:12345678:high', 'mp4', 'https://mp4-cdn77.xvideos-cdn.test/videos/mp4/1/2/3/xvideos.com_fake.mp4?e=1700000000&ri=1024&rs=85&h=high'],
      ['xvideos:12345678:low', 'mp4', 'https://mp4-cdn77.xvideos-cdn.test/videos/3gp/1/2/3/xvideos.com_fake.mp4?e=1700000000&ri=1024&rs=85&h=low'],
    ]);
    expect(items[1]).toMatchObject({ title: 'Fake clip & more', thumbnail: 'https://img-cdn.xvideos-cdn.test/thumbs169/fake.jpg', duration: 187, quality: 'high' });
  });

  it('reads an XNXX page the same way, and an embed from its video page', async () => {
    const xnxx = await resolvePage('https://www.xnxx.com/video-55awb78/fake', [[/xnxx/, `<meta property="og:title" content="XNXX clip"><script>html5player.setVideoUrlHigh("https://cdn.xnxx.test/high.mp4");</script>`]]);
    expect(rowsOf(xnxx.items)).toEqual([['xnxx:55awb78:high', 'mp4', 'https://cdn.xnxx.test/high.mp4']]);
    expect(xnxx.items[0].title).toBe('XNXX clip');
    const embed = await resolvePage('https://www.xvideos.com/embedframe/77', [[/^https:\/\/www\.xvideos\.com\/video77\/_$/, fixtureText('xvideos-page.html')]]);
    expect(embed.items).toHaveLength(3);
  });

  it('uses what the page’s player holds', async () => {
    const hint = { provider: 'xvideos', title: 'Hinted', low: '', high: 'https://cdn.xv.test/high.mp4', hls: '', thumbnail: '', duration: 10 };
    const { fetch, items } = await resolvePage('https://www.xvideos.com/video9/x', [], { hints: [hint] });
    expect(fetch).not.toHaveBeenCalled();
    expect(rowsOf(items)).toEqual([['xvideos:9:high', 'mp4', 'https://cdn.xv.test/high.mp4']]);
  });
});

describe('resolveTarget: xHamster', () => {
  const PAGE = 'https://xhamster.com/videos/fake-clip-xhAbC12';

  it('deciphers xplayerSettings’ sources, HLS first within a quality', async () => {
    const { items } = await resolvePage(PAGE, [[/xhamster/, fixtureText('xhamster-page.html')]]);
    expect(rowsOf(items)).toEqual([
      ['xhamster:xhAbC12:720p', 'hls', 'https://video.xhcdn.test/media/a2/021/618/011/720p.h264.mp4.m3u8'],
      ['xhamster:xhAbC12:480p', 'mp4', 'https://video.xhcdn.test/media/a4/021/618/011/480p.h264.mp4'],
      ['xhamster:xhAbC12:240p', 'mp4', 'https://video.xhcdn.test/legacy/240p.mp4'],
    ]);
    expect(variantsOf(items[0])).toEqual([
      ['hls', 'h264', 'https://video.xhcdn.test/media/a2/021/618/011/720p.h264.mp4.m3u8'],
      ['mp4', 'h264', 'https://video.xhcdn.test/media/a3/021/618/011/720p.h264.mp4'],
      ['mp4', 'av1', 'https://video.xhcdn.test/media/a7/021/618/011/720p.av1.mp4'],
    ]);
    expect(items[0]).toMatchObject({ title: 'Fake xHamster clip', thumbnail: 'https://thumb-p1.xhcdn.test/fake.jpg', duration: 95, headers: { Referer: PAGE } });
  });

  it('gives the HLS master when no quality has its own', async () => {
    const hint = { provider: 'xhamster', title: 'Hinted', sources: { hls: { url: 'https://video.xhcdn.test/013930000029b67214d998cb3043eb4cf44f09a3f1bbd3d73c/master.m3u8' }, standard: {} } };
    const { fetch, items } = await resolvePage(PAGE, [], { hints: [hint] });
    expect(fetch).not.toHaveBeenCalled();
    expect(rowsOf(items)).toEqual([['xhamster:xhAbC12:hls', 'hls', 'https://video.xhcdn.test/media/a1/021/618/011/master.m3u8']]);
  });

  it('follows an xembed.php page to the video’s page', async () => {
    const { fetch, items } = await resolvePage('https://xhamster.com/xembed.php?video=3328539', [
      [/xembed\.php/, '<a href="https://xhamster.com/videos/fake-clip-3328539" target="_blank">Fake</a>'],
      [/videos\/fake-clip-3328539$/, fixtureText('xhamster-page.html')],
    ]);
    expect(fetch.calls.map((call) => call.url)).toEqual(['https://xhamster.com/xembed.php?video=3328539', 'https://xhamster.com/videos/fake-clip-3328539']);
    expect(items[0]).toMatchObject({ key: 'xhamster:3328539:720p', headers: { Referer: 'https://xhamster.com/videos/fake-clip-3328539' } });
  });
});

describe('resolveTarget: SpankBang', () => {
  const PAGE = 'https://spankbang.com/7f3a1/video/fake+clip';

  it('reads stream_data: one row per quality, 4K included, DASH left out', async () => {
    const { items } = await resolvePage(PAGE, [[/spankbang/, fixtureText('spankbang-page.html')]]);
    expect(rowsOf(items)).toEqual([
      ['spankbang:7f3a1:2160p', 'mp4', 'https://vdownload-1.sb-cd.test/1/2/fake-4k.mp4?st=z&e=1'],
      ['spankbang:7f3a1:720p', 'mp4', 'https://vdownload-1.sb-cd.test/1/2/fake-720p.mp4?st=y&e=1'],
      ['spankbang:7f3a1:240p', 'mp4', 'https://vdownload-1.sb-cd.test/1/2/fake-240p.mp4?st=x&e=1'],
    ]);
    expect(variantsOf(items[1]).map(([format]) => format)).toEqual(['mp4', 'hls']);
    expect(items[0]).toMatchObject({ title: 'Fake & SpankBang clip', thumbnail: 'https://tbi.sb-cd.test/fake.jpg' });
  });

  it('asks its stream API when the page has no streams', async () => {
    const html = '<h1 title="API clip">x</h1><div data-streamkey="7f3a1b"></div>';
    const { fetch, items } = await resolvePage(PAGE, [
      [/\/video\//, html],
      [/\/api\/videos\/stream$/, { '480p': ['https://vdownload.sb-cd.test/480.mp4'], m3u8: ['https://hls.sb-cd.test/master.m3u8'] }],
    ]);
    const call = fetch.calls[1];
    expect(call.init).toMatchObject({ method: 'POST', body: 'id=7f3a1b&data=0', headers: { 'X-Requested-With': 'XMLHttpRequest', Referer: PAGE } });
    expect(rowsOf(items)).toEqual([
      ['spankbang:7f3a1:480p', 'mp4', 'https://vdownload.sb-cd.test/480.mp4'],
      ['spankbang:7f3a1:hls', 'hls', 'https://hls.sb-cd.test/master.m3u8'],
    ]);
  });
});

describe('resolveTarget: Eporner', () => {
  const PAGE = 'https://www.eporner.com/video-Fk3Ab9Cd2Ef/fake-clip/';

  it('asks /xhr/video with the hash computed from the page’s', async () => {
    const { fetch, items } = await resolvePage(PAGE, [[/\/video-/, fixtureText('eporner-page.html')], [/\/xhr\/video\//, fixtureText('eporner-video.json')]]);
    expect(fetch.calls[1].url).toBe('https://www.eporner.com/xhr/video/Fk3Ab9Cd2Ef?hash=470apokwojnc11mcsl01ic11io&device=generic&domain=www.eporner.com&fallback=false');
    expect(rowsOf(items)).toEqual([
      ['eporner:Fk3Ab9Cd2Ef:1080p', 'mp4', 'https://gvideo.eporner.test/1/2/Fk3Ab9Cd2Ef-1080p.mp4'],
      ['eporner:Fk3Ab9Cd2Ef:240p', 'mp4', 'https://gvideo.eporner.test/1/2/Fk3Ab9Cd2Ef-240p.mp4'],
      ['eporner:Fk3Ab9Cd2Ef:hls', 'hls', 'https://dash-cdn.eporner.test/hls/Fk3Ab9Cd2Ef/master.m3u8'],
    ]);
    expect(variantsOf(items[0])).toEqual([
      ['mp4', 'h264', 'https://gvideo.eporner.test/1/2/Fk3Ab9Cd2Ef-1080p.mp4'], ['mp4', 'av1', 'https://gvideo.eporner.test/1/2/Fk3Ab9Cd2Ef-1080p-av1.mp4'],
    ]);
    expect(items[0]).toMatchObject({ title: 'Fake Eporner clip', thumbnail: 'https://static-eu-cdn.eporner.test/thumbs/fake.jpg', duration: 125 });
  });

  it('gives nothing for a video that isn’t available', async () => {
    const { items } = await resolvePage(PAGE, [[/\/video-/, fixtureText('eporner-page.html')], [/\/xhr\/video\//, { available: false, message: 'Removed' }]]);
    expect(items).toEqual([]);
  });
});

describe('resolveTarget: YouJizz', () => {
  it('reads its encodings', async () => {
    const html = '<title>Fake YouJizz clip</title><script>var dataEncodings = [{"filename":"\\/\\/cdn.yj.test\\/720.mp4","name":"720","quality":"720"},{"filename":"\\/\\/cdn.yj.test\\/720.m3u8","name":"720"},{"filename":"//cdn.yj.test/360.mp4","name":"360"}];\n</script>';
    const { items } = await resolvePage('https://www.youjizz.com/videos/fake-clip-2189178.html', [[/youjizz/, html]]);
    expect(rowsOf(items)).toEqual([
      ['youjizz:2189178:720p', 'mp4', 'https://cdn.yj.test/720.mp4'],
      ['youjizz:2189178:360p', 'mp4', 'https://cdn.yj.test/360.mp4'],
    ]);
    expect(variantsOf(items[0]).map(([format]) => format)).toEqual(['mp4', 'hls']);
    expect(items[0].title).toBe('Fake YouJizz clip');
  });
});

describe('resolveTarget: KVS', () => {
  it('unscrambles the player’s files, one row per quality, with the player’s page as Referer', async () => {
    const { fetch, items } = await resolvePage('https://example.com/', [], { hints: [kvsHint()] });
    expect(fetch).not.toHaveBeenCalled();
    expect(rowsOf(items)).toEqual([
      ['kvs:www.kvs-example.test:105:1080p', 'mp4', 'https://www.kvs-example.test/get_file/1/plainhash/105000/105/105_1080p.mp4/'],
      ['kvs:www.kvs-example.test:105:720p', 'mp4', 'https://www.kvs-example.test/get_file/1/fbc523914cb457a03891f672e08daed6xyz/105000/105/105_720p.mp4/'],
      ['kvs:www.kvs-example.test:105:360p', 'mp4', 'https://www.kvs-example.test/get_file/1/fbc523914cb457a03891f672e08daed6xyz/105000/105/105.mp4/?br=1200'],
    ]);
    expect(items[0]).toMatchObject({
      title: 'Fake KVS clip', thumbnail: 'https://www.kvs-example.test/contents/videos_screenshots/0/105/preview.jpg', headers: { Referer: KVS_PAGE },
    });
  });

  it('skips what a wrong license can’t unscramble', async () => {
    const { items } = await resolvePage('https://example.com/', [], { hints: [kvsHint({ license: '' })] });
    expect(rowsOf(items)).toEqual([['kvs:www.kvs-example.test:105:1080p', 'mp4', 'https://www.kvs-example.test/get_file/1/plainhash/105000/105/105_1080p.mp4/']]);
  });
});

describe('resolveTarget: failures', () => {
  it('never throws and gives nothing for what it can’t read', async () => {
    const fetch = vi.fn(async () => { throw new Error('offline'); });
    const pornhub = { provider: 'pornhub', id: 'ph1', url: 'https://www.pornhub.com/view_video.php?viewkey=ph1' };
    expect(await resolveTarget(pornhub, { fetch })).toEqual({ items: [] });
    expect(await resolveTarget(null, { fetch })).toEqual({ items: [] });
    expect(await resolveTarget({ provider: 'vimeo', id: '1' }, { fetch })).toEqual({ items: [] });
    expect(await resolveTarget({ provider: 'pornhub', id: '' }, { fetch })).toEqual({ items: [] });
    expect(await resolveTarget(pornhub, {})).toEqual({ items: [] });
    expect(await resolveTarget(pornhub)).toEqual({ items: [] });
  });

  it.each([
    ['https://www.pornhub.com/view_video.php?viewkey=ph1', '<html>no player</html>'],
    ['https://www.xvideos.com/video1/x', '<html>gone</html>'],
    ['https://xhamster.com/videos/x-xhA1', '<script>window.initials = {"videoModel": {broken</script>'],
    ['https://spankbang.com/a1/video/x', '<html></html>'],
    ['https://www.eporner.com/video-abc/x/', '<html></html>'],
    ['https://www.youjizz.com/videos/x-1.html', '<html></html>'],
  ])('gives nothing for %s when the page has no player', async (pageUrl, html) => {
    expect((await resolvePage(pageUrl, [[/./, html]])).items).toEqual([]);
  });

  it('gives nothing when the site answers with an error', async () => {
    expect((await resolvePage('https://www.youporn.com/watch/1/', [])).items).toEqual([]);
  });
});

describe('resolved rows', () => {
  it('all pass the media list’s checks', async () => {
    const pages = [
      ['https://www.pornhub.com/view_video.php?viewkey=ph0fake1234', [[/view_video/, fixtureText('pornhub-page.html')], [/get_media/, fixtureText('pornhub-get-media.json')]]],
      ['https://www.xvideos.com/video12345678/fake_clip', [[/./, fixtureText('xvideos-page.html')]]],
      ['https://xhamster.com/videos/fake-clip-xhAbC12', [[/./, fixtureText('xhamster-page.html')]]],
      ['https://spankbang.com/7f3a1/video/fake+clip', [[/./, fixtureText('spankbang-page.html')]]],
      ['https://www.eporner.com/video-Fk3Ab9Cd2Ef/fake-clip/', [[/\/video-/, fixtureText('eporner-page.html')], [/\/xhr\//, fixtureText('eporner-video.json')]]],
    ];
    const items = (await Promise.all(pages.map(([pageUrl, routes]) => resolvePage(pageUrl, routes)))).flatMap((result) => result.items);
    items.push(...(await resolvePage('https://example.com/', [], { hints: [kvsHint()] })).items);
    expect(items.length).toBeGreaterThan(10);
    for (const item of items) {
      const checked = siteItem(item);
      expect(checked, item.key).toBeTruthy();
      expect(checked.variants ? checked.variants.length : 0).toBe(item.variants ? item.variants.length : 0);
      expect(checked.headers).toEqual(item.headers);
    }
    expect(new Set(items.map((item) => item.key)).size).toBe(items.length);
  });
});

// ------------------------------------------------------------------------------------------------- page hints
describe('pageHints', () => {
  function run(html, url, { prepare = () => {} } = {}) {
    const dom = new JSDOM(html, { url, runScripts: 'outside-only' });
    prepare(dom.window);
    return dom.window.eval(`(${pageHints.toString()})()`);
  }

  it('reads Pornhub’s flashvars_ global', () => {
    const hints = run('<meta name="twitter:title" content="Real title">', 'https://www.pornhub.com/view_video.php?viewkey=ph1', {
      prepare: (window) => {
        window.flashvars_901234 = {
          video_title: 'Mangled', image_url: 'https://ei.phncdn.test/1.jpg', video_duration: '125', closedCaptionsFile: 'https://www.pornhub.com/caption?id=1',
          mediaDefinitions: [
            { format: 'hls', videoUrl: 'https://hv-h.phncdn.test/720P_4000K_1.mp4/master.m3u8', quality: '720', height: 720 },
            { format: 'mp4', videoUrl: '/video/get_media?s=x', quality: [], remote: true },
            { format: 'hls', videoUrl: '' },
          ],
        };
      },
    });
    expect(hints).toEqual([{
      provider: 'pornhub', title: 'Real title', thumbnail: 'https://ei.phncdn.test/1.jpg', duration: 125, subtitle: 'https://www.pornhub.com/caption?id=1',
      definitions: [
        { format: 'hls', videoUrl: 'https://hv-h.phncdn.test/720P_4000K_1.mp4/master.m3u8', quality: '720', height: 720, videoSize: 0 },
        { format: 'mp4', videoUrl: 'https://www.pornhub.com/video/get_media?s=x', quality: [], height: 0, videoSize: 0 },
      ],
    }]);
  });

  it('reads YouPorn’s playervars from its inline script', () => {
    const [hint] = run(fixtureText('youporn-page.html'), 'https://www.youporn.com/watch/505835/fake/');
    expect(hint).toMatchObject({ provider: 'youporn', title: 'Fake YouPorn clip', duration: 300 });
    expect(hint.definitions.map((definition) => definition.videoUrl)).toEqual(['https://www.youporn.com/media/hls/?s=eyJrIjoiaGxzIn0', 'https://www.youporn.com/media/mp4/?s=eyJrIjoibXA0In0']);
  });

  it('reads html5player’s calls on XVideos', () => {
    expect(run(fixtureText('xvideos-page.html'), 'https://www.xvideos.com/video12345678/fake_clip')).toEqual([{
      provider: 'xvideos', title: 'Fake clip & more', thumbnail: 'https://img-cdn.xvideos-cdn.test/thumbs169/fake.jpg', duration: 187,
      low: 'https://mp4-cdn77.xvideos-cdn.test/videos/3gp/1/2/3/xvideos.com_fake.mp4?e=1700000000&ri=1024&rs=85&h=low',
      high: 'https://mp4-cdn77.xvideos-cdn.test/videos/mp4/1/2/3/xvideos.com_fake.mp4?e=1700000000&ri=1024&rs=85&h=high',
      hls: 'https://hls-cdn77.xvideos-cdn.test/videos/hls/1/2/3/fake/hls.m3u8?e=1700000000&h=hls',
    }]);
  });

  it('reads xHamster’s window.initials', () => {
    const hints = run('', 'https://xhamster.com/videos/fake-xhAbC12', {
      prepare: (window) => {
        window.initials = {
          videoModel: { title: 'Fake', thumbURL: 'https://thumb.test/1.jpg', duration: 95 },
          xplayerSettings: { sources: { hls: { url: 'https://v.test/a.m3u8' }, standard: { h264: [{ quality: '720p', label: '720p', url: 'https://v.test/720.mp4' }, null] } } },
        };
      },
    });
    expect(hints).toEqual([{
      provider: 'xhamster', title: 'Fake', thumbnail: 'https://thumb.test/1.jpg', duration: 95,
      sources: { hls: { url: 'https://v.test/a.m3u8', fallback: '' }, standard: { h264: [{ quality: '720p', label: '720p', url: 'https://v.test/720.mp4', fallback: '' }] } },
    }]);
  });

  it('reads SpankBang’s stream_data', () => {
    const hints = run('<h1 title="Fake &amp; clip">x</h1>', 'https://spankbang.com/7f3a1/video/x', {
      prepare: (window) => { window.stream_data = { '720p': ['https://v.test/720.mp4'], '480p': [], m3u8: ['https://v.test/a.m3u8'] }; },
    });
    expect(hints).toEqual([{ provider: 'spankbang', title: 'Fake & clip', thumbnail: '', streams: { '720p': 'https://v.test/720.mp4', m3u8: 'https://v.test/a.m3u8' } }]);
  });

  it('reads Eporner’s hash', () => {
    expect(run(fixtureText('eporner-page.html'), 'https://www.eporner.com/video-Fk3Ab9Cd2Ef/fake-clip/')).toEqual([{
      provider: 'eporner', hash: '0f1e2d3c4b5a69788796a5b4c3d2e1f0', title: 'Fake Eporner clip', thumbnail: 'https://static-eu-cdn.eporner.test/thumbs/fake.jpg', duration: 'PT2M5S', av1: true,
    }]);
  });

  it('reads a KVS player’s flashvars on any site', () => {
    const hints = run('<title>Site title</title><script src="/player/kt_player.js?v=1"></script>', KVS_PAGE, {
      prepare: (window) => {
        window.flashvars = {
          video_id: '105', license_code: '$603825119617271', video_title: 'Fake KVS clip', preview_url: '/contents/preview.jpg',
          video_url: KVS_SCRAMBLED, video_url_text: '360p', video_alt_url: 'https://cdn.test/no-kvs.mp4', video_alt_url2_text: '720p', rnd: '1',
        };
      },
    });
    expect(hints).toEqual([{
      provider: 'kvs', id: '105', title: 'Fake KVS clip', thumbnail: 'https://www.kvs-example.test/contents/preview.jpg', license: '$603825119617271',
      sources: [{ name: 'video_url', url: KVS_SCRAMBLED, label: '360p' }],
    }]);
  });

  it('finds nothing elsewhere, and never throws', () => {
    expect(run('<script>var flashvars = {};</script>', 'https://example.com/')).toEqual([]);
    expect(run('', 'https://www.pornhub.com/', { prepare: (window) => { window.flashvars_1 = { mediaDefinitions: [] }; } })).toEqual([]);
    const hints = run('', 'https://xhamster.com/videos/x-1', {
      prepare: (window) => {
        Object.defineProperty(window, 'initials', { get() { throw new Error('no'); } });
        Object.defineProperty(window, 'flashvars', { get() { throw new Error('no'); } });
      },
    });
    expect(hints).toEqual([]);
  });
});
