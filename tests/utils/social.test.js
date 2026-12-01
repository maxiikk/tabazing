import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { JSDOM } from 'jsdom';
import { pageHints, targetsOf, resolveTarget } from '../../utils/social.js';

const fixtureText = (name) => readFileSync(resolve(process.cwd(), 'tests/fixtures/social', name), 'utf8');
const fixture = (name) => JSON.parse(fixtureText(name));
const escapeAttribute = (text) => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** A response: text, or bytes in the character set its content type names. */
function answer(body, { status = 200, type = 'text/html; charset=utf-8' } = {}) {
  const bytes = body instanceof Uint8Array ? body : new TextEncoder().encode(typeof body === 'string' ? body : JSON.stringify(body));
  return {
    ok: status >= 200 && status < 300, status, headers: { get: (name) => (name.toLowerCase() === 'content-type' ? type : null) },
    text: async () => new TextDecoder().decode(bytes), arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  };
}
const json = (body) => answer(body, { type: 'application/json' });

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

/** What pageFetch() answers: the body already read as UTF-8. */
const pageAnswer = (text, status = 200) => ({ ok: status === 200, status, url: '', headers: {}, text });

/** windows-1251 bytes of ASCII and Russian letters, as VK sends them. */
const windows1251 = (value) => Uint8Array.from([...value].map((character) => {
  const code = character.charCodeAt(0);
  if (code < 128) return code;
  if (code >= 0x410 && code <= 0x44f) return 0xc0 + code - 0x410;
  return { 'ё': 0xb8, 'Ё': 0xa8 }[character];
}));

async function resolvePage(pageUrl, routes, { frameUrls = [], hints = [], pageFetch } = {}) {
  const [target] = targetsOf({ pageUrl, frameUrls, hints });
  const fetch = fakeFetch(routes);
  const result = await resolveTarget(target, { fetch, pageFetch, pageUrl });
  return { target, fetch, ...result };
}
const keys = (items) => items.map((item) => item.key);

// ------------------------------------------------------------------------------------------------- targets
describe('targetsOf', () => {
  const only = (pageUrl, frameUrls = []) => targetsOf({ pageUrl, frameUrls });

  it('reads the pages and embeds of every site', () => {
    const cases = [
      ['https://vk.com/video-77521_162222515', { provider: 'vk', id: '-77521_162222515' }],
      ['https://vk.com/videos-77521?z=video-77521_162222515%2Fpl_-77521_-2', { provider: 'vk', id: '-77521_162222515' }],
      ['https://vkvideo.ru/video-1_2?list=ln-abc', { provider: 'vk', id: '-1_2', list: 'ln-abc' }],
      ['https://vk.com/clip-3_4', { provider: 'vk', id: '-3_4' }],
      ['https://vk.com/video_ext.php?oid=-123&id=456239017&hash=abcdef', { provider: 'vk', id: '-123_456239017', hash: 'abcdef' }],
      ['https://ok.ru/video/20079905452', { provider: 'ok', id: '20079905452' }],
      ['https://ok.ru/videoembed/20079905452?autoplay=1', { provider: 'ok', id: '20079905452' }],
      ['https://dzen.ru/video/watch/6002240ff8b1af50bb2da5e3?from=feed', { provider: 'dzen', id: '6002240ff8b1af50bb2da5e3', url: 'https://dzen.ru/video/watch/6002240ff8b1af50bb2da5e3' }],
      ['https://dzen.ru/shorts/6002240ff8b1af50bb2da5e3', { provider: 'dzen', id: '6002240ff8b1af50bb2da5e3', url: 'https://dzen.ru/shorts/6002240ff8b1af50bb2da5e3' }],
      ['https://frontend.vh.yandex.ru/player/4dbb36ec4e0526d58f9f2dc8f0ecf374', { provider: 'yandexvideo', id: '4dbb36ec4e0526d58f9f2dc8f0ecf374' }],
      ['https://yandex.ru/portal/video?stream_id=4dbb36ec4e0526d58f9f2dc8f0ecf374', { provider: 'yandexvideo', id: '4dbb36ec4e0526d58f9f2dc8f0ecf374' }],
      ['https://yadi.sk/i/TM2xsIVsgjY4uw', { provider: 'yandexdisk', id: 'TM2xsIVsgjY4uw', url: 'https://yadi.sk/i/TM2xsIVsgjY4uw' }],
      ['https://disk.yandex.ru/d/AbCdEfGh123/Sub%20folder/clip.mp4', { provider: 'yandexdisk', id: 'AbCdEfGh123', url: 'https://disk.yandex.ru/d/AbCdEfGh123', path: '/Sub folder/clip.mp4' }],
      ['https://www.facebook.com/reel/1195289147628387#top', { provider: 'facebook', id: '1195289147628387', url: 'https://www.facebook.com/reel/1195289147628387' }],
      ['https://www.facebook.com/someone/videos/10154383743583686/', { provider: 'facebook', id: '10154383743583686' }],
      ['https://www.facebook.com/watch/?v=10154383743583686', { provider: 'facebook', id: '10154383743583686' }],
      ['https://fb.watch/abcDEF123/', { provider: 'facebook', id: 'abcDEF123', url: 'https://fb.watch/abcDEF123/' }],
      ['https://www.facebook.com/share/v/1AbCdEf/', { provider: 'facebook', id: '1AbCdEf' }],
      ['https://www.instagram.com/reel/Chunk8-jurw/', { provider: 'instagram', id: 'Chunk8-jurw' }],
      ['https://www.instagram.com/someone/p/BQ0eAlwhDrw/?img_index=2', { provider: 'instagram', id: 'BQ0eAlwhDrw' }],
      ['https://x.com/CaptainAmerica/status/719944021058060289/video/1', { provider: 'twitter', id: '719944021058060289' }],
      ['https://mobile.twitter.com/i/web/status/440322224407314432', { provider: 'twitter', id: '440322224407314432' }],
      ['https://platform.twitter.com/embed/Tweet.html?id=440322224407314432', { provider: 'twitter', id: '440322224407314432' }],
      ['https://www.tiktok.com/@hankgreen1/video/7047596209028074758?lang=en', { provider: 'tiktok', id: '7047596209028074758', user: 'hankgreen1' }],
      ['https://www.tiktok.com/embed/v2/7047596209028074758', { provider: 'tiktok', id: '7047596209028074758' }],
      ['https://www.reddit.com/r/videos/comments/6rrwyj/that_small_heart_attack/', { provider: 'reddit', id: '6rrwyj' }],
      ['https://www.reddit.com/gallery/abc123', { provider: 'reddit', id: 'abc123' }],
      ['https://redd.it/6rrwyj', { provider: 'reddit', id: '6rrwyj' }],
      ['https://v.redd.it/zv89llsvexdz', { provider: 'reddit', id: 'zv89llsvexdz', video: 'zv89llsvexdz' }],
      ['https://www.bilibili.com/video/BV13x41117TL/', { provider: 'bilibili', id: 'BV13x41117TL', video: 'BV13x41117TL' }],
      ['https://www.bilibili.com/video/BV13x41117TL?p=2', { provider: 'bilibili', id: 'BV13x41117TL_p2', video: 'BV13x41117TL', page: 2 }],
      ['https://player.bilibili.com/player.html?bvid=BV13x41117TL&page=1', { provider: 'bilibili', id: 'BV13x41117TL', video: 'BV13x41117TL' }],
    ];
    for (const [url, expected] of cases) {
      const targets = only(url);
      expect(targets, url).toHaveLength(1);
      expect(targets[0], url).toMatchObject({ ...expected, frameUrl: url });
    }
  });

  it('reads nothing of other pages or of what isn’t an address', () => {
    for (const url of ['https://example.com/video-1_2', 'https://vk.com/feed', 'https://www.facebook.com/someone', 'https://www.instagram.com/someone/', 'https://x.com/home', 'ftp://vk.com/video-1_2', 'not an address']) {
      expect(only(url), url).toEqual([]);
    }
    expect(targetsOf()).toEqual([]);
    expect(targetsOf({ pageUrl: 42, frameUrls: 'x', hints: 'y' })).toEqual([]);
  });

  it('reads the frames, with their own addresses, once each', () => {
    const frame = 'https://vk.com/video_ext.php?oid=-123&id=456239017&hash=abcdef';
    const targets = targetsOf({ pageUrl: 'https://example.com/', frameUrls: [frame, frame, 'https://www.youtube.com/embed/x', 'https://www.facebook.com/plugins/video.php?href=https%3A%2F%2Fwww.facebook.com%2Fwatch%2F%3Fv%3D10154383743583686'] });
    expect(targets).toEqual([
      { provider: 'vk', id: '-123_456239017', hash: 'abcdef', frameUrl: frame },
      {
        provider: 'facebook', id: '10154383743583686', url: 'https://www.facebook.com/plugins/video.php?href=https%3A%2F%2Fwww.facebook.com%2Fwatch%2F%3Fv%3D10154383743583686',
        frameUrl: 'https://www.facebook.com/plugins/video.php?href=https%3A%2F%2Fwww.facebook.com%2Fwatch%2F%3Fv%3D10154383743583686',
      },
    ]);
  });

  it('adds the hints, and gives the page’s own target what its hint knows', () => {
    const targets = targetsOf({
      pageUrl: 'https://www.instagram.com/reel/Chunk8-jurw/',
      hints: [
        { provider: 'instagram', id: 'Chunk8-jurw', lsd: 'token-1' },
        { provider: 'twitter', id: '440322224407314432', frameUrl: 'https://example.com/frame' },
        { provider: 'tiktok', id: '7047596209028074758' },
        { provider: 'reddit', id: 'abc123', title: 'T', src: 'https://v.redd.it/x/HLSPlaylist.m3u8' },
        { provider: 'vk', id: 'nope' },
        { provider: 'dzen', id: '6002240ff8b1af50bb2da5e3' },
        { provider: 'unknown', id: '1' },
        null,
      ],
    });
    expect(targets).toEqual([
      { provider: 'instagram', id: 'Chunk8-jurw', lsd: 'token-1', frameUrl: 'https://www.instagram.com/reel/Chunk8-jurw/' },
      { provider: 'twitter', id: '440322224407314432', frameUrl: 'https://example.com/frame' },
      { provider: 'tiktok', id: '7047596209028074758', frameUrl: 'https://www.instagram.com/reel/Chunk8-jurw/' },
      { provider: 'reddit', id: 'abc123', hint: { title: 'T', src: 'https://v.redd.it/x/HLSPlaylist.m3u8' }, frameUrl: 'https://www.instagram.com/reel/Chunk8-jurw/' },
    ]);
  });

  it('names a Bilibili hint’s part as its page does', () => {
    const [target] = targetsOf({ pageUrl: 'https://www.bilibili.com/video/BV13x41117TL?p=2', hints: [{ provider: 'bilibili', id: 'BV13x41117TL', page: 2, video: [] }] });
    expect(target).toMatchObject({ id: 'BV13x41117TL_p2', page: 2, hint: { page: 2, video: [] } });
  });

  it('keeps at most 20 targets', () => {
    const hints = Array.from({ length: 30 }, (_, i) => ({ provider: 'twitter', id: String(1000 + i) }));
    expect(targetsOf({ pageUrl: 'https://example.com/', hints })).toHaveLength(20);
  });
});

// ------------------------------------------------------------------------------------------------- page hints
describe('pageHints', () => {
  function run(html, url, { scripts = false, prepare = () => {} } = {}) {
    const dom = new JSDOM(html, { url, runScripts: scripts ? 'dangerously' : 'outside-only' });
    prepare(dom.window);
    return dom.window.eval(`(${pageHints.toString()})()`);
  }

  it('reads VK’s video and the videos the page lists', () => {
    const html = '<meta property="og:title" content="Noize MC"><div data-video="-1_2"></div><div data-video="-77521_162222515"></div><div data-video="nope"></div>';
    expect(run(html, 'https://vk.com/video-77521_162222515')).toEqual([
      { provider: 'vk', id: '-77521_162222515', title: 'Noize MC' },
      { provider: 'vk', id: '-1_2' },
    ]);
  });

  it('reads OK.ru’s players', () => {
    const options = { flashvars: { metadata: JSON.stringify({ movie: { id: '20079905452' } }) } };
    expect(run(`<div data-options="${escapeAttribute(JSON.stringify(options))}"></div><div data-options="{broken"></div>`, 'https://ok.ru/video/20079905452'))
      .toEqual([{ provider: 'ok', id: '20079905452' }]);
  });

  it('reads Dzen’s video from its page data', () => {
    const hints = run('', 'https://dzen.ru/video/watch/6002240ff8b1af50bb2da5e3', {
      prepare: (window) => window.eval(`window._params = { ssrData: { videoMetaResponse: { link: 'https://dzen.ru/video/watch/6002240ff8b1af50bb2da5e3', title: 'Clip', image: 'https://avatars.dzeninfra.ru/x', video: { duration: 61, streams: ['https://vd.okcdn.ru/?type=3&ct=0', 'javascript:x'], resolutions: [{ width: 1280, height: 720, sizeInBytes: 5 }] } } } }`),
    });
    expect(hints).toEqual([{
      provider: 'dzen', id: '6002240ff8b1af50bb2da5e3', title: 'Clip', thumbnail: 'https://avatars.dzeninfra.ru/x', duration: 61,
      streams: ['https://vd.okcdn.ru/?type=3&ct=0'], resolutions: [{ width: 1280, height: 720, size: 5 }],
    }]);
  });

  it('reads Facebook’s videos from the page’s data', () => {
    const [reel] = run(fixtureText('facebook-reel.html'), 'https://www.facebook.com/reel/1195289147628387');
    expect(reel).toMatchObject({ provider: 'facebook', id: '1195289147628387', height: 848, width: 480 });
    expect(reel.xml).toContain('<MPD');
    const [plugin] = run(fixtureText('facebook-plugin.html'), 'https://www.facebook.com/plugins/video.php?href=x');
    expect(plugin).toMatchObject({ provider: 'facebook', id: '10154383743583686', hd: expect.stringMatching(/^https:/), sd: expect.stringMatching(/^https:/) });
  });

  it('reads Instagram’s post and its LSD token', () => {
    expect(run('<script>x = ["LSD",[],{"token":"AVq1"}]</script>', 'https://www.instagram.com/reel/Chunk8-jurw/')).toEqual([{ provider: 'instagram', id: 'Chunk8-jurw', lsd: 'AVq1' }]);
    expect(run('', 'https://www.instagram.com/explore/')).toEqual([]);
  });

  it('reads embedded tweets and TikToks on any site, and X’s timeline', () => {
    const html = '<blockquote class="twitter-tweet"><a href="https://twitter.com/x/status/440322224407314432">t</a></blockquote>'
      + '<blockquote class="tiktok-embed" data-video-id="7047596209028074758"></blockquote>';
    expect(run(html, 'https://example.com/')).toEqual([{ provider: 'twitter', id: '440322224407314432' }, { provider: 'tiktok', id: '7047596209028074758' }]);
    const timeline = '<article><div data-testid="videoPlayer"></div><a href="/x/status/719944021058060289"><time></time></a></article><article><a href="/x/status/1"><time></time></a></article>';
    expect(run(timeline, 'https://x.com/home')).toEqual([{ provider: 'twitter', id: '719944021058060289' }]);
  });

  it('reads TikTok’s video, trimmed, only on its own page', () => {
    const [hint] = run(fixtureText('tiktok-page.html'), 'https://www.tiktok.com/@hankgreen1/video/7047596209028074758');
    expect(hint).toMatchObject({ provider: 'tiktok', id: '7047596209028074758' });
    expect(hint.item.video.bitrateInfo.length).toBeGreaterThan(0);
    expect(hint.item).not.toHaveProperty('stats');
    expect(run(fixtureText('tiktok-page.html'), 'https://www.tiktok.com/@hankgreen1/video/1')).toEqual([]);
  });

  it('reads Reddit’s players', () => {
    const packaged = { playbackMp4s: { duration: 12, permutations: [{ source: { url: 'https://packaged-media.redd.it/a.mp4', dimensions: { width: 264, height: 480 }, bitrateBps: 900000 } }] } };
    const html = `<shreddit-player post-id="t3_6rrwyj" post-title="That small heart attack." src="https://v.redd.it/zv89llsvexdz/HLSPlaylist.m3u8" poster="https://external-preview.redd.it/p.jpg" packaged-media-json="${escapeAttribute(JSON.stringify(packaged))}"></shreddit-player><shreddit-player post-id="nope"></shreddit-player>`;
    expect(run(html, 'https://www.reddit.com/r/videos/comments/6rrwyj/')).toEqual([{
      provider: 'reddit', id: '6rrwyj', title: 'That small heart attack.', src: 'https://v.redd.it/zv89llsvexdz/HLSPlaylist.m3u8', thumbnail: 'https://external-preview.redd.it/p.jpg',
      captions: '', duration: 12, files: [{ url: 'https://packaged-media.redd.it/a.mp4', width: 264, height: 480, bandwidth: 900000 }],
    }]);
  });

  it('reads Bilibili’s streams', () => {
    const [hint] = run(fixtureText('bilibili-page.html'), 'https://www.bilibili.com/video/BV13x41117TL/', { scripts: true });
    expect(hint).toMatchObject({ provider: 'bilibili', id: 'BV13x41117TL', page: 1 });
    expect(hint.video[0]).toEqual({ url: expect.stringMatching(/^https:/), bandwidth: expect.any(Number), codecs: expect.any(String), width: expect.any(Number), height: expect.any(Number) });
    expect(hint.audio.length).toBeGreaterThan(0);
  });

  it('never throws, whatever the page holds', () => {
    const broken = '<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">{broken</script><script type="application/json">{"playable_url": broken</script>';
    for (const url of ['https://www.tiktok.com/@a/video/1', 'https://www.facebook.com/reel/1', 'https://www.bilibili.com/video/BV13x41117TL']) {
      expect(run(broken, url, { prepare: (window) => window.eval('window.__playinfo__ = { data: { dash: 5 } }; window._params = null') })).toEqual([]);
    }
  });
});

// ------------------------------------------------------------------------------------------------- resolving
describe('resolveTarget', () => {
  describe('VK', () => {
    const page = 'https://vk.com/video-77521_162222515';
    const russian = () => fixtureText('vk-al-video.json').replaceAll('Noize MC - Video', 'Ёлка и Привет');

    it('lists the MP4 files and subtitles, read in windows-1251', async () => {
      const { items, fetch } = await resolvePage(page, [[/al_video\.php/, () => answer(windows1251(russian()), { type: 'application/json; charset=windows-1251' })]]);
      expect(fetch.calls[0]).toMatchObject({ url: 'https://vk.com/al_video.php?act=show', init: { method: 'POST', credentials: 'include', body: expect.stringContaining('video=-77521_162222515') } });
      expect(items.map(({ key, kind, quality, width, format }) => ({ key, kind, quality, width, format }))).toEqual([
        { key: 'vk:-77521_162222515:240p', kind: 'video', quality: '240p', width: 320, format: 'mp4' },
        { key: 'vk:-77521_162222515:144p', kind: 'video', quality: '144p', width: expect.any(Number), format: 'mp4' },
        { key: 'vk:-77521_162222515:subtitle:en', kind: 'subtitle', quality: 'en', width: undefined, format: 'vtt' },
      ]);
      expect(items[0]).toMatchObject({ provider: 'vk', title: 'Ёлка и Привет', codec: 'h264', sources: ['site'] });
      expect(items[2].title).toBe('Ёлка и Привет (English)');
    });

    it('asks from the page when the background can’t, keeping the page’s title over a broken one', async () => {
      const pageFetch = vi.fn(async () => pageAnswer(new TextDecoder().decode(windows1251(russian()))));
      const { items } = await resolvePage(page, [[/al_video/, () => answer('<!--{"payload":[["3"],[]]}', { status: 200 })]], {
        hints: [{ provider: 'vk', id: '-77521_162222515', title: 'Ёлка и Привет' }], pageFetch,
      });
      expect(pageFetch).toHaveBeenCalledWith('https://vk.com/al_video.php?act=show', expect.objectContaining({ method: 'POST', frameUrl: page }));
      expect(items[0]).toMatchObject({ key: 'vk:-77521_162222515:240p', title: 'Ёлка и Привет' });
    });

    it('falls back on the embed’s player with the embed’s hash', async () => {
      const frame = 'https://vk.com/video_ext.php?oid=-123&id=456239017&hash=abcdef';
      const { items, fetch } = await resolvePage('https://example.com/', [
        [/video_ext\.php/, () => answer(fixtureText('vk-embed.html'))],
        [/al_video/, () => json({ payload: ['3', []] })],
      ], { frameUrls: [frame] });
      expect(fetch.calls[1].url).toBe(frame);
      expect(keys(items)).toEqual(['vk:-123_456239017:360p', 'vk:-123_456239017:240p']);
      expect(items[0].title).toBe('Embed & title');
    });

    it('finds nothing behind an error without a hash', async () => {
      expect((await resolvePage(page, [[/al_video/, () => json({ payload: ['3', []] })]])).items).toEqual([]);
    });
  });

  it('OK.ru: lists every quality of the page’s player', async () => {
    const { items } = await resolvePage('https://ok.ru/video/20079905452', [[/ok\.ru\/video\//, () => answer(fixtureText('ok-page.html'))]]);
    expect(items.map((item) => item.quality)).toEqual(['720p', '480p', '360p', '240p', '144p']);
    expect(items[0]).toMatchObject({ key: 'ok:20079905452:720p', kind: 'video', format: 'mp4', title: 'Культура меняет нас (прекрасный ролик!))' });
  });

  it('Dzen: lists the files without their dzen_dash mark', async () => {
    const { items } = await resolvePage('https://dzen.ru/video/watch/6002240ff8b1af50bb2da5e3', [[/dzen\.ru/, () => answer(fixtureText('dzen-page.html'))]]);
    expect(items.map(({ quality, width, size }) => [quality, width, size])).toEqual([
      ['720p', 1280, 70243150], ['480p', 852, 40423219], ['360p', 640, expect.any(Number)], ['240p', 426, 12115763], ['144p', 256, expect.any(Number)],
    ]);
    for (const item of items) expect(item.url).not.toContain('dzen_dash');
  });

  it('Yandex Video: gives the HLS stream when there is no file', async () => {
    const { items, fetch } = await resolvePage('https://frontend.vh.yandex.ru/player/4dbb36ec4e0526d58f9f2dc8f0ecf374', [[/v23\/player/, () => json(fixture('yandex-video.json'))]]);
    expect(fetch.calls[0].url).toBe('https://frontend.vh.yandex.ru/v23/player/4dbb36ec4e0526d58f9f2dc8f0ecf374.json?stream_options=hires&disable_trackings=1');
    expect(items).toEqual([expect.objectContaining({
      key: 'yandexvideo:4dbb36ec4e0526d58f9f2dc8f0ecf374:hls', format: 'hls', duration: 5575, title: 'Русский Вудсток - главный рок-фест в истории СССР / вДудь', thumbnail: expect.stringMatching(/^https:\/\/avatars/),
    })]);
  });

  describe('Yandex Disk', () => {
    it('gives a public file', async () => {
      const { items, fetch } = await resolvePage('https://yadi.sk/i/TM2xsIVsgjY4uw', [[/cloud-api/, () => json(fixture('yandex-disk-file.json'))]]);
      expect(fetch.calls[0].url).toContain('public_key=https%3A%2F%2Fyadi.sk%2Fi%2FTM2xsIVsgjY4uw');
      expect(items).toEqual([expect.objectContaining({ key: 'yandexdisk:TM2xsIVsgjY4uw:/', kind: 'video', format: 'mp4', size: 51470392, title: 'Cars 18.07.2025' })]);
    });

    it('gives a folder’s videos and sounds', async () => {
      const { items } = await resolvePage('https://disk.yandex.ru/d/AbCdEfGh123', [[/cloud-api/, () => json(fixture('yandex-disk-folder.json'))]]);
      expect(items.map(({ key, kind, format, title }) => [key, kind, format, title])).toEqual([
        ['yandexdisk:AbCdEfGh123:/Beach.mp4', 'video', 'mp4', 'Beach'],
        ['yandexdisk:AbCdEfGh123:/Song.mp3', 'audio', 'mp3', 'Song'],
      ]);
    });

    it('asks for a download link when the file has none', async () => {
      const file = { ...fixture('yandex-disk-file.json') };
      delete file.file;
      const { items } = await resolvePage('https://yadi.sk/i/TM2xsIVsgjY4uw', [
        [/resources\/download/, () => json({ href: 'https://downloader.disk.yandex.ru/disk/x' })],
        [/cloud-api/, () => json(file)],
      ]);
      expect(items[0].url).toBe('https://downloader.disk.yandex.ru/disk/x');
    });
  });

  describe('Facebook', () => {
    it('lists a reel’s DASH files with its own file', async () => {
      const { items } = await resolvePage('https://www.facebook.com/reel/1195289147628387', [[/facebook\.com/, () => answer(fixtureText('facebook-reel.html'))]]);
      expect(items.map(({ quality, videoOnly }) => [quality, !!videoOnly])).toEqual([['480p', false], ['360p', true]]);
      expect(items[0]).toMatchObject({ height: 848, width: 480, title: 'A reel by someone' });
      expect(items[0].variants).toHaveLength(2);
      expect(items[0].variants[0]).not.toHaveProperty('audio');
    });

    it('pairs an embed’s DASH files with the sound', async () => {
      const { items } = await resolvePage('https://www.facebook.com/plugins/video.php?href=https%3A%2F%2Fwww.facebook.com%2Fwatch%2F%3Fv%3D10154383743583686', [[/facebook\.com/, () => answer(fixtureText('facebook-plugin.html'))]]);
      expect(items.map((item) => item.quality)).toEqual(['1080p', '720p', '540p', '360p', '70 kbps']);
      expect(items[1].audio).toMatchObject({ format: 'm4a', url: expect.stringMatching(/^https:/) });
      expect(items[4]).toMatchObject({ key: 'facebook:10154383743583686:audio', kind: 'audio' });
    });

    it('reads a hint without asking, and says when the only files are protected', async () => {
      const xml = '<MPD><Period><AdaptationSet contentType="video"><ContentProtection schemeIdUri="x"/><Representation height="720" width="1280" mimeType="video/mp4"><BaseURL>https://video.xx.fbcdn.net/v.mp4</BaseURL></Representation></AdaptationSet></Period></MPD>';
      const { items, protected: locked, fetch } = await resolvePage('https://www.facebook.com/reel/1', [], { hints: [{ provider: 'facebook', id: '1', xml, sd: '', hd: '' }] });
      expect(fetch).not.toHaveBeenCalled();
      expect(items).toEqual([]);
      expect(locked).toBe(true);

      const hinted = await resolvePage('https://www.facebook.com/reel/1', [], { hints: [{ provider: 'facebook', id: '1', sd: 'https://video.xx.fbcdn.net/sd.mp4', title: 'Hinted' }] });
      expect(hinted.items).toEqual([expect.objectContaining({ key: 'facebook:1:sd', url: 'https://video.xx.fbcdn.net/sd.mp4', title: 'Hinted' })]);
    });
  });

  describe('Instagram', () => {
    const lsdPage = () => answer('x "LSD",[],{"token":"abc"} y');

    it('asks the logged-out GraphQL with the page’s LSD token', async () => {
      const { items, fetch } = await resolvePage('https://www.instagram.com/reel/Chunk8-jurw/', [[/\/p\/Chunk8-jurw\//, lsdPage], [/api\/graphql/, () => json(fixture('instagram-graphql.json'))]]);
      const graphql = fetch.calls.find((call) => call.url.endsWith('/api/graphql'));
      expect(graphql.init.headers).toMatchObject({ 'X-FB-LSD': 'abc', 'X-IG-App-ID': '936619743392459' });
      expect(new URLSearchParams(graphql.init.body).get('variables')).toBe('{"media_id":"2913440072144448240"}');
      expect(items.map((item) => item.quality)).toEqual(['720p', '640p', '540p', '480p', '360p', '270p']);
      expect(items[0].variants[0]).toMatchObject({ format: 'mp4', codec: 'h264' });
      expect(items[0].variants[0]).not.toHaveProperty('videoOnly');
      expect(items[0].title).toBe('“Gingerton”');
    });

    it('lists every picture and video of a carousel', async () => {
      const { items } = await resolvePage('https://www.instagram.com/p/BQ0eAlwhDrw/', [[/\/p\/BQ0eAlwhDrw\//, lsdPage], [/api\/graphql/, () => json(fixture('instagram-carousel.json'))]]);
      expect(keys(items)).toEqual(['instagram:BQ0eAlwhDrw:1:640p', 'instagram:BQ0eAlwhDrw:2:640p', 'instagram:BQ0eAlwhDrw:3:image']);
      expect(items[2]).toMatchObject({ kind: 'image', format: 'jpg', width: 720, height: 720, title: 'Surprise! Swipe left on the post above to see more. 3' });
    });

    it('asks the media API from the page when the user is logged in', async () => {
      const media = fixture('instagram-graphql.json').data.xig_polaris_media.if_not_gated_logged_out;
      const pageFetch = vi.fn(async () => pageAnswer(JSON.stringify({ items: [media] })));
      const { items, fetch } = await resolvePage('https://www.instagram.com/reel/Chunk8-jurw/', [], { pageFetch });
      expect(pageFetch).toHaveBeenCalledWith('https://www.instagram.com/api/v1/media/2913440072144448240/info/', expect.objectContaining({ frameUrl: 'https://www.instagram.com/reel/Chunk8-jurw/' }));
      expect(fetch).not.toHaveBeenCalled();
      expect(items[0].key).toBe('instagram:Chunk8-jurw:720p');
    });
  });

  describe('X / Twitter', () => {
    it('lists a video’s MP4 files by size from the syndication API', async () => {
      const { items, fetch } = await resolvePage('https://x.com/CaptainAmerica/status/719944021058060289', [[/cdn\.syndication\.twimg\.com/, () => json(fixture('twitter-video.json'))]]);
      expect(fetch.calls[0].url).toMatch(/^https:\/\/cdn\.syndication\.twimg\.com\/tweet-result\?id=719944021058060289&token=[a-z0-9]+&lang=en$/);
      expect(items.map((item) => item.quality)).toEqual(['720p', '360p', '180p']);
      expect(items[0]).toMatchObject({ estimated: true, title: expect.stringMatching(/^Captain America - @King0fNerd/) });
    });

    it('gives the photos at full size and the GIFs as MP4', async () => {
      const { items } = await resolvePage('https://twitter.com/x/status/440322224407314432', [[/syndication/, () => json(fixture('twitter-photo-gif.json'))]]);
      expect(items.map(({ key, kind, format }) => [key, kind, format])).toEqual([['twitter:440322224407314432:1:image', 'image', 'jpg'], ['twitter:440322224407314432:2:270p', 'video', 'mp4']]);
      expect(items[0]).toMatchObject({ url: expect.stringMatching(/\.jpg\?name=orig$/), width: 1920, height: 1080 });
    });

    it('finds nothing in a withheld tweet', async () => {
      expect((await resolvePage('https://x.com/a/status/1', [[/syndication/, () => json(fixture('twitter-tombstone.json'))]])).items).toEqual([]);
    });
  });

  describe('TikTok', () => {
    const page = 'https://www.tiktok.com/@hankgreen1/video/7047596209028074758';

    it('lists the video, its sound and subtitles, with TikTok as the referrer', async () => {
      const { items } = await resolvePage(page, [[/tiktok\.com/, () => answer(fixtureText('tiktok-page.html'))]]);
      expect(items.map(({ kind, quality, format }) => [kind, quality, format])).toEqual([['video', '576p', 'mp4'], ['audio', undefined, 'mp3'], ['subtitle', 'eng-US', 'vtt']]);
      expect(items[0]).toMatchObject({ codec: 'h264', size: 5076682 });
      expect(items[0].variants).toHaveLength(4);
      expect(items[2].title).toMatch(/\(English\)$/);
      for (const item of items) expect(item.headers).toEqual({ Referer: 'https://www.tiktok.com/' });
    });

    it('reads the page’s hint without asking', async () => {
      const dom = new JSDOM(fixtureText('tiktok-page.html'), { url: page, runScripts: 'outside-only' });
      const hints = dom.window.eval(`(${pageHints.toString()})()`);
      const { items, fetch } = await resolvePage(page, [], { hints });
      expect(fetch).not.toHaveBeenCalled();
      expect(items[0].key).toBe('tiktok:7047596209028074758:576p');
    });

    it('finds nothing when the page says the video is gone', async () => {
      const gone = '<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">{"__DEFAULT_SCOPE__":{"webapp.video-detail":{"statusCode":10204}}}</script>';
      expect((await resolvePage(page, [[/tiktok/, () => answer(gone)]])).items).toEqual([]);
    });
  });

  describe('Reddit', () => {
    const mpd = [/v\.redd\.it\/zv89llsvexdz\/DASHPlaylist\.mpd/, () => answer(fixtureText('reddit.mpd'), { type: 'application/dash+xml' })];

    it('pairs a post’s DASH files with the sound', async () => {
      const { items, fetch } = await resolvePage('https://www.reddit.com/r/videos/comments/6rrwyj/that_small_heart_attack/', [[/\.json/, () => json(fixture('reddit-video.json'))], mpd]);
      expect(fetch.calls[0].url).toBe('https://www.reddit.com/comments/6rrwyj/.json?raw_json=1');
      expect(items.map((item) => item.quality)).toEqual(['264p', '198p', '132p', '131 kbps']);
      expect(items[0]).toMatchObject({ url: 'https://v.redd.it/zv89llsvexdz/DASH_2_4_M', height: 480, estimated: true, audio: { url: 'https://v.redd.it/zv89llsvexdz/audio', format: 'm4a' }, title: 'That small heart attack.' });
    });

    it('lists a gallery in its order, and a single picture', async () => {
      const gallery = await resolvePage('https://www.reddit.com/gallery/abc123', [[/\.json/, () => json(fixture('reddit-gallery.json'))]]);
      expect(gallery.items.map(({ key, format }) => [key, format])).toEqual([['reddit:abc123:image:1', 'gif'], ['reddit:abc123:image:2', 'jpg']]);
      expect(gallery.items[1].url).not.toContain('&amp;');
      const picture = await resolvePage('https://www.reddit.com/r/pics/comments/img999/a_picture/', [[/\.json/, () => json(fixture('reddit-image.json'))]]);
      expect(picture.items).toEqual([expect.objectContaining({ key: 'reddit:img999:image', url: 'https://i.redd.it/k3j4h5g6.jpeg', width: 3024, height: 4032 })]);
    });

    it('reads a player’s hint: its packaged file, its DASH files, its captions', async () => {
      const hint = {
        provider: 'reddit', id: '6rrwyj', title: 'Hinted', src: 'https://v.redd.it/zv89llsvexdz/HLSPlaylist.m3u8', thumbnail: '', captions: 'https://v.redd.it/zv89llsvexdz/wh_ben_en/en.vtt', duration: 12,
        files: [{ url: 'https://packaged-media.redd.it/a.mp4', width: 264, height: 480, bandwidth: 3000000 }],
      };
      const { items, fetch } = await resolvePage('https://www.reddit.com/r/videos/comments/6rrwyj/', [mpd], { hints: [hint] });
      expect(fetch.calls.map((call) => call.url)).toEqual(['https://v.redd.it/zv89llsvexdz/DASHPlaylist.mpd']);
      expect(items[0]).toMatchObject({ quality: '264p', url: 'https://packaged-media.redd.it/a.mp4', title: 'Hinted' });
      expect(items[0].variants).toHaveLength(2);
      expect(items.at(-1)).toMatchObject({ kind: 'subtitle', quality: 'en', url: hint.captions });
    });

    it('reads a v.redd.it address from its manifest alone', async () => {
      const { items } = await resolvePage('https://v.redd.it/zv89llsvexdz', [mpd]);
      expect(keys(items)[0]).toBe('reddit:zv89llsvexdz:264p');
    });
  });

  it('Bilibili: pairs each quality with the sound, with Bilibili as the referrer', async () => {
    const { items } = await resolvePage('https://www.bilibili.com/video/BV13x41117TL', [[/bilibili\.com\/video/, () => answer(fixtureText('bilibili-page.html'))]]);
    expect(items.map((item) => item.quality)).toEqual(['480p', '360p', '191 kbps']);
    expect(items[0]).toMatchObject({ width: 852, codec: 'h264', audio: { format: 'm4a' }, headers: { Referer: 'https://www.bilibili.com/' } });
    expect(items[0].variants).toHaveLength(2);
  });

  describe('failures', () => {
    it('finds nothing behind an HTTP error', async () => {
      for (const url of ['https://ok.ru/video/1', 'https://dzen.ru/video/watch/6002240ff8b1af50bb2da5e3', 'https://x.com/a/status/1', 'https://www.reddit.com/comments/abc/', 'https://www.bilibili.com/video/BV13x41117TL']) {
        expect((await resolvePage(url, [])).items, url).toEqual([]);
      }
    });

    it('never throws', async () => {
      const throwing = vi.fn(async () => { throw new Error('offline'); });
      expect(await resolveTarget({ provider: 'twitter', id: '1' }, { fetch: throwing })).toEqual({ items: [] });
      expect(await resolveTarget({ provider: 'facebook', id: '1' }, { fetch: throwing, pageFetch: throwing, pageUrl: 'https://www.facebook.com/reel/1' })).toEqual({ items: [] });
      expect(await resolveTarget({ provider: 'nope', id: '1' }, { fetch: throwing })).toEqual({ items: [] });
      expect(await resolveTarget({ provider: 'twitter', id: 1 }, { fetch: throwing })).toEqual({ items: [] });
      expect(await resolveTarget({ provider: 'twitter', id: '1' })).toEqual({ items: [] });
      expect(await resolveTarget(null, { fetch: throwing })).toEqual({ items: [] });
      expect(throwing).toHaveBeenCalledTimes(3);
    });
  });
});
