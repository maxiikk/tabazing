import { describe, it, expect, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pageHints, targetsOf, resolveTarget } from '../../utils/providers.js';

const fixture = (name) => JSON.parse(readFileSync(resolve(process.cwd(), 'tests/fixtures/providers', `${name}.json`), 'utf8'));

function answer(body, { status = 200 } = {}) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return { ok: status >= 200 && status < 300, status, json: async () => JSON.parse(text), text: async () => text };
}

/** A fetch answering by the first route whose pattern the address matches (404 for none); its calls kept. */
function fakeFetch(routes) {
  const calls = [];
  const fetchImplementation = vi.fn(async (url, init = {}) => {
    calls.push({ url, init });
    const route = routes.find(([pattern]) => (typeof pattern === 'function' ? pattern(url, init) : pattern.test(url)));
    if (!route) return answer('', { status: 404 });
    const reply = route[1];
    return typeof reply === 'function' ? reply(url, init) : answer(reply);
  });
  return Object.assign(fetchImplementation, { calls });
}

const keysOf = (result) => result.items.map((item) => item.key);
const PAGE = 'https://blog.example.com/post';

// ------------------------------------------------------------------------------------------------- targets
describe('targetsOf', () => {
  const first = (pageUrl) => targetsOf({ pageUrl })[0] || null;

  it('reads the pages and players of every site', () => {
    const cases = [
      ['https://vimeo.com/76979871', { provider: 'vimeo', id: '76979871' }],
      ['https://vimeo.com/76979871/abcdef0123', { provider: 'vimeo', id: '76979871', hash: 'abcdef0123' }],
      ['https://player.vimeo.com/video/76979871?h=abcdef0123&badge=0', { provider: 'vimeo', id: '76979871', hash: 'abcdef0123' }],
      ['https://vimeo.com/channels/staffpicks/76979871', { provider: 'vimeo', id: '76979871' }],
      ['https://www.dailymotion.com/video/x89eyek', { provider: 'dailymotion', id: 'x89eyek' }],
      ['https://www.dailymotion.com/embed/video/x89eyek?autoplay=1', { provider: 'dailymotion', id: 'x89eyek' }],
      ['https://dai.ly/x89eyek', { provider: 'dailymotion', id: 'x89eyek' }],
      ['https://geo.dailymotion.com/player/xa1b2.html?video=x89eyek', { provider: 'dailymotion', id: 'x89eyek' }],
      ['https://fast.wistia.net/embed/iframe/2t267lavm8?videoFoam=true', { provider: 'wistia', id: '2t267lavm8' }],
      ['https://home.wistia.com/medias/2t267lavm8', { provider: 'wistia', id: '2t267lavm8' }],
      ['https://players.brightcove.net/1752604059001/S13cJdUBz_default/index.html?videoId=5550679964001', { provider: 'brightcove', account: '1752604059001', player: 'S13cJdUBz', embed: 'default', id: '5550679964001' }],
      ['https://cdn.jwplayer.com/players/nPripu9l-ALJ3XQCI.html', { provider: 'jwplayer', id: 'nPripu9l' }],
      ['https://cdnapisec.kaltura.com/p/1770401/sp/177040100/embedIframeJs/uiconf_id/2/partner_id/1770401?iframeembed=true&entry_id=0_58u8kme7&flashvars[ks]=abc-1',
        { provider: 'kaltura', partner: '1770401', id: '0_58u8kme7', service: 'https://cdnapisec.kaltura.com', ks: 'abc-1' }],
      ['https://share.vidyard.com/watch/oTDMPlUv--51Th455G5u7Q', { provider: 'vidyard', id: 'oTDMPlUv--51Th455G5u7Q' }],
      ['https://play.vidyard.com/oTDMPlUv--51Th455G5u7Q.html?v=4', { provider: 'vidyard', id: 'oTDMPlUv--51Th455G5u7Q' }],
      ['https://embed.vidyard.com/share/oTDMPlUv--51Th455G5u7Q', { provider: 'vidyard', id: 'oTDMPlUv--51Th455G5u7Q' }],
      ['https://streamable.com/dnd1', { provider: 'streamable', id: 'dnd1' }],
      ['https://streamable.com/e/dnd1?loop=0', { provider: 'streamable', id: 'dnd1' }],
      ['https://www.loom.com/share/43d05f362f734614a2e81b4694a3a523?sid=1', { provider: 'loom', id: '43d05f362f734614a2e81b4694a3a523' }],
      ['https://clips.twitch.tv/FaintLightGullWholeWheat', { provider: 'twitch', id: 'FaintLightGullWholeWheat' }],
      ['https://clips.twitch.tv/embed?clip=FaintLightGullWholeWheat&parent=example.com', { provider: 'twitch', id: 'FaintLightGullWholeWheat' }],
      ['https://www.twitch.tv/ea/clip/FaintLightGullWholeWheat?filter=clips', { provider: 'twitch', id: 'FaintLightGullWholeWheat' }],
      ['https://rutube.ru/video/3eac3b4561676c17df9132a9a1e62e3e/', { provider: 'rutube', id: '3eac3b4561676c17df9132a9a1e62e3e' }],
      ['https://rutube.ru/video/private/3eac3b4561676c17df9132a9a1e62e3e/?p=Secret_1', { provider: 'rutube', id: '3eac3b4561676c17df9132a9a1e62e3e', key: 'Secret_1' }],
      ['https://rutube.ru/play/embed/3eac3b4561676c17df9132a9a1e62e3e', { provider: 'rutube', id: '3eac3b4561676c17df9132a9a1e62e3e' }],
    ];
    for (const [pageUrl, expected] of cases) expect(first(pageUrl), pageUrl).toEqual({ ...expected, referer: pageUrl });
  });

  it('leaves out pages that are no video', () => {
    for (const pageUrl of [
      'https://example.com/', 'https://vimeo.com/channels/staffpicks', 'https://streamable.com/login', 'https://www.dailymotion.com/',
      'https://players.brightcove.net/1/x_default/index.html', 'https://cdnapisec.kaltura.com/p/1770401/', 'javascript:alert(1)', 'not an address',
    ]) expect(first(pageUrl), pageUrl).toBeNull();
    expect(targetsOf()).toEqual([]);
  });

  it('frames are asked about with the page as their Referer, each video once', () => {
    const targets = targetsOf({ pageUrl: PAGE, frameUrls: ['https://player.vimeo.com/video/1234', 'https://vimeo.com/1234', 'https://example.com/ad', 'https://streamable.com/e/dnd1'] });
    expect(targets).toEqual([{ provider: 'vimeo', id: '1234', referer: PAGE }, { provider: 'streamable', id: 'dnd1', referer: PAGE }]);
  });

  it('keeps 20 targets at most', () => {
    const frameUrls = Array.from({ length: 30 }, (unused, i) => `https://player.vimeo.com/video/${1000 + i}`);
    expect(targetsOf({ pageUrl: PAGE, frameUrls })).toHaveLength(20);
  });

  it('reads the hints, with the frame that found them as the Referer, players last', () => {
    const frameUrl = 'https://cdn.example.com/frame.html';
    const targets = targetsOf({
      pageUrl: PAGE,
      hints: [
        { provider: 'player', url: 'https://media.example.com/clip.mp4', title: 'Clip', duration: 'PT1M30S', quality: '720p', height: 720 },
        { provider: 'wistia', id: '2t267lavm8', frameUrl },
        { provider: 'brightcove', account: '1752604059001', player: 'S13cJdUBz', embed: 'default', id: '5550679964001' },
        { provider: 'kaltura', partner: '1770401', id: '0_58u8kme7' },
        { provider: 'jwplayer', id: 'nPripu9l' },
        { provider: 'vidyard', id: 'oTDMPlUv--51Th455G5u7Q' },
        { provider: 'dailymotion', id: 'x89eyek' },
        { provider: 'embed', url: 'https://www.loom.com/embed/43d05f362f734614a2e81b4694a3a523' },
        { provider: 'player', url: 'https://vimeo.com/76979871' },
        { provider: 'player', url: 'https://media.example.com/live/master.m3u8?x=1', mime: 'application/x-mpegURL' },
        { provider: 'player', url: 'https://media.example.com/song', mime: 'audio/mpeg' },
      ],
    });
    expect(targets.slice(0, 8)).toEqual([
      { provider: 'wistia', id: '2t267lavm8', referer: frameUrl },
      { provider: 'brightcove', account: '1752604059001', player: 'S13cJdUBz', embed: 'default', id: '5550679964001', referer: PAGE },
      { provider: 'kaltura', partner: '1770401', id: '0_58u8kme7', referer: PAGE },
      { provider: 'jwplayer', id: 'nPripu9l' },
      { provider: 'vidyard', id: 'oTDMPlUv--51Th455G5u7Q' },
      { provider: 'dailymotion', id: 'x89eyek' },
      { provider: 'loom', id: '43d05f362f734614a2e81b4694a3a523', referer: PAGE },
      { provider: 'vimeo', id: '76979871', referer: PAGE },
    ]);
    const players = targets.slice(8);
    expect(players.map(({ format, kind }) => [format, kind])).toEqual([['mp4', 'video'], ['hls', 'video'], ['mp3', 'audio']]);
    expect(players[0]).toMatchObject({ provider: 'player', id: expect.stringMatching(/^[\da-f]{8}$/), url: 'https://media.example.com/clip.mp4', title: 'Clip', duration: 90, height: 720, quality: '720p', referer: PAGE });
  });

  it('leaves out hints that are wrong or not media', () => {
    const hints = [
      null, 'text', { provider: 'wistia', id: 'short' }, { provider: 'brightcove', account: 'abc', id: '1' }, { provider: 'kaltura', partner: '1', id: 'nope' },
      { provider: 'jwplayer', id: '../../x' }, { provider: 'player', url: 'https://example.com/page.html' }, { provider: 'player', url: 'ftp://example.com/a.mp4' },
      { provider: 'unknown', id: 'x' },
    ];
    expect(targetsOf({ pageUrl: PAGE, hints })).toEqual([]);
  });
});

// ------------------------------------------------------------------------------------------------- Vimeo
describe('Vimeo', () => {
  it('a video only offered with DRM says it is protected', async () => {
    const fetchImplementation = fakeFetch([[/player\.vimeo\.com\/video\/76979871\/config/, fixture('vimeo-drm')]]);
    expect(await resolveTarget({ provider: 'vimeo', id: '76979871' }, { fetch: fetchImplementation, pageUrl: PAGE })).toEqual({ items: [], protected: true });
  });

  it('progressive files per quality, the HLS master when taller, subtitles and the picture; asked with the embedding page as Referer', async () => {
    const fetchImplementation = fakeFetch([
      [/player\.vimeo\.com\/video\/76979871\/config\?h=abcdef0123$/, fixture('vimeo-progressive')],
      [/avc\/playlist\.m3u8/, () => answer('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=9000000,RESOLUTION=3840x2160\nhigh.m3u8\n')],
    ]);
    const target = { provider: 'vimeo', id: '76979871', hash: 'abcdef0123', referer: 'https://embedder.example.com/page' };
    const result = await resolveTarget(target, { fetch: fetchImplementation, pageUrl: PAGE });
    expect(fetchImplementation.calls[0].init).toMatchObject({ headers: { Referer: 'https://embedder.example.com/page' }, credentials: 'include' });
    expect(keysOf(result)).toEqual(['vimeo:76979871:1080p', 'vimeo:76979871:720p', 'vimeo:76979871:360p', 'vimeo:76979871:hls', 'vimeo:76979871:subtitle:en', 'vimeo:76979871:thumbnail']);
    expect(result.items[0]).toMatchObject({ provider: 'vimeo', kind: 'video', format: 'mp4', height: 1080, width: 1920, quality: '1080p', codec: 'h264', title: 'The New Vimeo Player (You Know, For Videos)', duration: 62, sources: ['site'] });
    expect(result.items[3]).toMatchObject({ format: 'hls', height: 2160, quality: '2160p', url: expect.stringContaining('/avc/playlist.m3u8') });
    expect(result.items[4]).toMatchObject({ kind: 'subtitle', format: 'vtt', url: 'https://player.vimeo.com/texttrack/140662.vtt?token=x', title: 'The New Vimeo Player (You Know, For Videos) (English)' });
    expect(result.items[5]).toMatchObject({ kind: 'image', format: 'jpg', url: 'https://i.vimeocdn.com/video/452001751-d_1280' });
    expect(result.protected).toBeUndefined();
  });

  it('the HLS master is left out when it offers nothing taller', async () => {
    const fetchImplementation = fakeFetch([
      [/config$/, fixture('vimeo-progressive')],
      [/\.m3u8/, () => answer('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1,RESOLUTION=1920x1080\nx.m3u8\n')],
    ]);
    expect(keysOf(await resolveTarget({ provider: 'vimeo', id: '76979871' }, { fetch: fetchImplementation }))).not.toContain('vimeo:76979871:hls');
    expect(fetchImplementation.calls[0].init.headers.Referer).toBe('https://vimeo.com/');
  });
});

// ------------------------------------------------------------------------------------------------- Dailymotion
describe('Dailymotion', () => {
  it('the HLS master and the largest picture', async () => {
    const fetchImplementation = fakeFetch([[/dailymotion\.com\/player\/metadata\/video\/x89eyek\?app=com\.dailymotion\.neon$/, fixture('dailymotion')]]);
    const result = await resolveTarget({ provider: 'dailymotion', id: 'x89eyek' }, { fetch: fetchImplementation });
    expect(keysOf(result)).toEqual(['dailymotion:x89eyek:hls', 'dailymotion:x89eyek:thumbnail']);
    expect(result.items[0]).toMatchObject({ kind: 'video', format: 'hls', title: fixture('dailymotion').title, duration: 2756, thumbnail: 'https://s2.dmcdn.net/v/Tncwi1g3fkW3ysbHi/x1080' });
  });

  it('MP4s per quality when there are some, and subtitles', async () => {
    const metadata = fixture('dailymotion');
    metadata.qualities['720'] = [{ type: 'video/mp4', url: 'https://www.dailymotion.com/cdn/H264-1280x720/video/x89eyek.mp4?token=x' }];
    metadata.subtitles = { enable: true, data: { fr: { label: 'Français', urls: ['https://static.dmcdn.net/x89eyek/fr.srt'] } } };
    const fetchImplementation = fakeFetch([[/metadata/, metadata], [/\.m3u8/, () => answer('#EXTM3U\n#EXT-X-STREAM-INF:RESOLUTION=1920x1080\nx\n')]]);
    const result = await resolveTarget({ provider: 'dailymotion', id: 'x89eyek' }, { fetch: fetchImplementation });
    expect(keysOf(result)).toEqual(['dailymotion:x89eyek:720p', 'dailymotion:x89eyek:hls', 'dailymotion:x89eyek:subtitle:fr', 'dailymotion:x89eyek:thumbnail']);
    expect(result.items[0]).toMatchObject({ format: 'mp4', height: 720, width: 1280 });
    expect(result.items[2]).toMatchObject({ format: 'srt', quality: 'fr' });
  });

  it('nothing for a video it won’t give', async () => {
    const fetchImplementation = fakeFetch([[/metadata/, { error: { type: 'DM007', title: 'Video geo restricted' } }]]);
    expect(await resolveTarget({ provider: 'dailymotion', id: 'x89eyek' }, { fetch: fetchImplementation })).toEqual({ items: [] });
  });
});

// ------------------------------------------------------------------------------------------------- Wistia
describe('Wistia', () => {
  it('each quality, the captions and the still', async () => {
    const fetchImplementation = fakeFetch([[/fast\.wistia\.net\/embed\/medias\/2t267lavm8\.json$/, fixture('wistia')]]);
    const result = await resolveTarget({ provider: 'wistia', id: '2t267lavm8', referer: PAGE }, { fetch: fetchImplementation });
    expect(fetchImplementation.calls[0].init).toEqual({ headers: { Referer: PAGE } });
    expect(keysOf(result)).toEqual(['1080p', '720p', '540p', '360p', '224p', 'subtitle:eng', 'thumbnail'].map((suffix) => `wistia:2t267lavm8:${suffix}`));
    expect(result.items[0]).toMatchObject({ kind: 'video', format: 'mp4', height: 1080, title: 'Embed Your Media', duration: 139 });
    expect(result.items[0].url).not.toMatch(/\.bin$/);
    expect(result.items[5]).toMatchObject({ kind: 'subtitle', format: 'vtt', url: 'https://fast.wistia.net/embed/captions/2t267lavm8.vtt?language=eng' });
    expect(result.items[6].url).toMatch(/\.jpg$/);
  });

  it('nothing for a video behind a password', async () => {
    const media = fixture('wistia');
    media.media.embed_options = { plugin: { passwordProtectedVideo: { on: 'true' } } };
    const fetchImplementation = fakeFetch([[/medias/, media]]);
    expect(await resolveTarget({ provider: 'wistia', id: '2t267lavm8' }, { fetch: fetchImplementation })).toEqual({ items: [] });
  });
});

// ------------------------------------------------------------------------------------------------- Brightcove
describe('Brightcove', () => {
  const target = { provider: 'brightcove', account: '1752604059001', player: 'S13cJdUBz', embed: 'default', id: '5550679964001', referer: PAGE };
  const playback = /edge\.api\.brightcove\.com\/playback\/v1\/accounts\/1752604059001\/videos\/5550679964001$/;

  it('the MP4, the HLS master when taller, the poster; with the player’s policy key and the page as Referer', async () => {
    const fetchImplementation = fakeFetch([
      [/players\.brightcove\.net\/1752604059001\/S13cJdUBz_default\/config\.json$/, fixture('brightcove-config')],
      [playback, fixture('brightcove')],
      [/\.m3u8/, () => answer('#EXTM3U\n#EXT-X-STREAM-INF:RESOLUTION=1920x1080\nx\n')],
    ]);
    const result = await resolveTarget(target, { fetch: fetchImplementation });
    const asked = fetchImplementation.calls.find((call) => playback.test(call.url));
    expect(asked.init.headers).toEqual({ Accept: 'application/json;pk=BCpkFIXTUREKEY', Referer: PAGE, Origin: 'https://blog.example.com' });
    expect(keysOf(result)).toEqual(['brightcove:5550679964001:720p', 'brightcove:5550679964001:hls', 'brightcove:5550679964001:thumbnail']);
    expect(result.items[0]).toMatchObject({ format: 'mp4', height: 720, title: 'Down the River', duration: 12, url: expect.stringMatching(/^https:/), headers: { Referer: PAGE, Origin: 'https://blog.example.com' } });
    expect(result.items[0].variants).toBeUndefined();
    expect(result.items[1]).toMatchObject({ format: 'hls', height: 1080, url: expect.stringMatching(/^https:/) });
  });

  it('the policy key from the player’s script when its config has none', async () => {
    const fetchImplementation = fakeFetch([
      [/config\.json$/, {}],
      [/index\.min\.js$/, () => answer('var a={accountId:"1",policyKey:"BCpkFROMSCRIPT"};')],
      [playback, fixture('brightcove')],
    ]);
    await resolveTarget(target, { fetch: fetchImplementation });
    expect(fetchImplementation.calls.find((call) => playback.test(call.url)).init.headers.Accept).toBe('application/json;pk=BCpkFROMSCRIPT');
  });

  it('protected when every source has DRM, nothing when the video is refused', async () => {
    const video = fixture('brightcove');
    video.sources = video.sources.map((source) => ({ ...source, key_systems: { 'com.widevine.alpha': {} } }));
    expect(await resolveTarget(target, { fetch: fakeFetch([[/config\.json$/, fixture('brightcove-config')], [playback, video]]) })).toEqual({ items: [], protected: true });
    const refused = [{ error_code: 'ACCESS_DENIED', message: 'Policy key is not valid' }];
    expect(await resolveTarget(target, { fetch: fakeFetch([[/config\.json$/, fixture('brightcove-config')], [playback, () => answer(refused, { status: 403 })]]) })).toEqual({ items: [] });
    expect(await resolveTarget(target, { fetch: fakeFetch([]) })).toEqual({ items: [] });
  });
});

// ------------------------------------------------------------------------------------------------- JW Player
describe('JW Player', () => {
  it('MP4s per height (WebM as a variant), the audio-only files and the largest picture', async () => {
    const fetchImplementation = fakeFetch([[/cdn\.jwplayer\.com\/v2\/media\/nPripu9l$/, fixture('jwplayer')], [/\.m3u8/, () => answer('#EXTM3U\n#EXT-X-STREAM-INF:RESOLUTION=1280x608\nx\n')]]);
    const result = await resolveTarget({ provider: 'jwplayer', id: 'nPripu9l' }, { fetch: fetchImplementation });
    expect(keysOf(result)).toEqual(['608p', '406p', '270p', '180p', 'audio:mp3', 'audio:m4a', 'thumbnail'].map((suffix) => `jwplayer:nPripu9l:${suffix}`));
    expect(result.items[2]).toMatchObject({ format: 'mp4', variants: [expect.objectContaining({ format: 'mp4' }), expect.objectContaining({ format: 'webm' })] });
    expect(result.items[4]).toMatchObject({ kind: 'audio', format: 'mp3', quality: expect.stringMatching(/ kbps$/) });
    expect(result.items[0]).toMatchObject({ title: 'Big Buck Bunny Trailer', duration: 32 });
  });

  it('protected when every source has DRM', async () => {
    const media = fixture('jwplayer');
    media.playlist[0].sources = media.playlist[0].sources.map((source) => ({ ...source, drm: { widevine: { url: 'https://license.example.com' } } }));
    expect(await resolveTarget({ provider: 'jwplayer', id: 'nPripu9l' }, { fetch: fakeFetch([[/v2\/media/, media]]) })).toEqual({ items: [], protected: true });
  });
});

// ------------------------------------------------------------------------------------------------- Kaltura
describe('Kaltura', () => {
  const target = { provider: 'kaltura', partner: '1770401', id: '0_58u8kme7', referer: PAGE };

  it('the ready flavors per height, the original as a variant, signed with the page’s origin', async () => {
    const fetchImplementation = fakeFetch([[/cdnapisec\.kaltura\.com\/api_v3\/service\/multirequest$/, fixture('kaltura')]]);
    const result = await resolveTarget({ ...target, ks: 'session1' }, { fetch: fetchImplementation });
    const [call] = fetchImplementation.calls;
    expect(call.init.method).toBe('POST');
    expect(JSON.parse(call.init.body)).toMatchObject({ partnerId: '1770401', 1: { widgetId: '_1770401' }, 3: { entryId: '0_58u8kme7' } });
    expect(keysOf(result)).toEqual(['kaltura:0_58u8kme7:720p', 'kaltura:0_58u8kme7:360p', 'kaltura:0_58u8kme7:176p', 'kaltura:0_58u8kme7:thumbnail']);
    expect(result.items[0].url).toMatch(/\/flavorId\/0_bulli3b4\/ks\/session1\?referrer=/);
    expect(result.items[0].url.endsWith(`?referrer=${btoa('https://blog.example.com')}`)).toBe(true);
    expect(result.items[0].variants.map((variant) => variant.format)).toEqual(['mp4', 'mp4']);
    expect(result.items[0].variants[1].url).toContain('/flavorId/0_fdronbng/');
    expect(result.items[2]).toMatchObject({ format: '3gp', height: 176 });
    expect(result.items[0]).toMatchObject({ title: 'NUT10: 2017-02-07 10:30', duration: 5394 });
  });

  it('protected when the only ready flavors are Widevine', async () => {
    const answers = fixture('kaltura');
    answers[2] = answers[2].map((flavor) => ({ ...flavor, fileExt: 'wvm' }));
    expect(await resolveTarget(target, { fetch: fakeFetch([[/multirequest/, answers]]) })).toEqual({ items: [], protected: true });
  });
});

// ------------------------------------------------------------------------------------------------- Vidyard, Streamable, Loom, Twitch, Rutube
describe('Vidyard', () => {
  it('each chapter’s MP4s, asked and fetched with Vidyard’s player as Referer', async () => {
    const fetchImplementation = fakeFetch([[/play\.vidyard\.com\/player\/oTDMPlUv--51Th455G5u7Q\.json$/, fixture('vidyard')], [/\.m3u8/, () => answer('#EXTM3U\n#EXT-X-STREAM-INF:RESOLUTION=1280x720\nx\n')]]);
    const result = await resolveTarget({ provider: 'vidyard', id: 'oTDMPlUv--51Th455G5u7Q' }, { fetch: fetchImplementation });
    expect(fetchImplementation.calls[0].init.headers).toEqual({ Referer: 'https://play.vidyard.com/' });
    expect(keysOf(result)).toEqual(['720p', '480p', '360p', 'thumbnail'].map((suffix) => `vidyard:oTDMPlUv--51Th455G5u7Q:${suffix}`));
    expect(result.items[0]).toMatchObject({ format: 'mp4', title: 'Homepage Video', duration: 99, headers: { Referer: 'https://play.vidyard.com/' } });
  });
});

describe('Streamable', () => {
  it('its files with the scheme they leave out', async () => {
    const fetchImplementation = fakeFetch([[/ajax\.streamable\.com\/videos\/dnd1$/, fixture('streamable')]]);
    const result = await resolveTarget({ provider: 'streamable', id: 'dnd1' }, { fetch: fetchImplementation });
    expect(keysOf(result)).toEqual(['streamable:dnd1:720p', 'streamable:dnd1:360p', 'streamable:dnd1:thumbnail']);
    expect(result.items[0]).toMatchObject({ url: 'https://cdn-cf-west.streamable.com/video/mp4/dnd1.mp4?token=x', codec: 'h264', duration: 62 });
    expect(result.items[2].url).toBe('https://cdn-cf-west.streamable.com/image/dnd1.jpg?token=x');
  });

  it('nothing while it is still being processed', async () => {
    expect(await resolveTarget({ provider: 'streamable', id: 'dnd1' }, { fetch: fakeFetch([[/videos/, { ...fixture('streamable'), status: 1 }]]) })).toEqual({ items: [] });
  });
});

describe('Loom', () => {
  const id = '43d05f362f734614a2e81b4694a3a523';

  it('the whole HLS master in place of its split one', async () => {
    const { graphql, 'raw-url': raw } = fixture('loom');
    const fetchImplementation = fakeFetch([
      [/loom\.com\/graphql$/, graphql],
      [/transcoded-url$/, () => ({ ok: true, status: 204, json: async () => { throw new SyntaxError('empty'); }, text: async () => '' })],
      [/raw-url$/, raw],
    ]);
    const result = await resolveTarget({ provider: 'loom', id }, { fetch: fetchImplementation });
    expect(fetchImplementation.calls.map((call) => call.init.credentials)).toEqual(['include', 'include', 'include']);
    expect(JSON.parse(fetchImplementation.calls[2].init.body).anonID).toMatch(/^[\da-f-]{36}$/);
    expect(result.items).toEqual([expect.objectContaining({
      key: `loom:${id}:hls`, format: 'hls', title: 'A Ruler for Windows - 28 March 2022', duration: 27, url: expect.stringContaining('/resource/hls/playlist.m3u8?Policy=x'),
    })]);
  });

  it('a downloadable MP4 as a row of its height; nothing for a video behind a password', async () => {
    const { graphql } = fixture('loom');
    const fetchImplementation = fakeFetch([[/graphql$/, graphql], [/transcoded-url$/, { url: 'https://cdn.loom.com/sessions/transcoded/abc.mp4?Expires=1' }]]);
    expect(keysOf(await resolveTarget({ provider: 'loom', id }, { fetch: fetchImplementation }))).toEqual([`loom:${id}:720p`]);
    const locked = fakeFetch([[/graphql$/, { data: { getVideo: { __typename: 'VideoPasswordMissingOrIncorrect' } } }]]);
    expect(await resolveTarget({ provider: 'loom', id }, { fetch: locked })).toEqual({ items: [] });
  });
});

describe('Twitch clips', () => {
  const target = { provider: 'twitch', id: 'FaintLightGullWholeWheat' };
  const persisted = (url, init) => /gql\.twitch\.tv/.test(url) && init.body.startsWith('[');
  const plain = (url, init) => /gql\.twitch\.tv/.test(url) && init.body.startsWith('{');

  it('the landscape qualities, signed with the clip’s token', async () => {
    const fetchImplementation = fakeFetch([[persisted, fixture('twitch-persisted')]]);
    const result = await resolveTarget(target, { fetch: fetchImplementation });
    expect(fetchImplementation.calls[0].init.headers['Client-ID']).toBe('ue6666qo983tsx6so1t0vnawi233wa');
    expect(keysOf(result)).toEqual(['twitch:FaintLightGullWholeWheat:1080p', 'twitch:FaintLightGullWholeWheat:thumbnail']);
    const url = new URL(result.items[0].url);
    expect(url.searchParams.get('sig')).toBe('fixturesignature');
    expect(JSON.parse(url.searchParams.get('token'))).toMatchObject({ clip_slug: 'FaintLightGullWholeWheat' });
    expect(result.items[0]).toMatchObject({ height: 1080, width: 1920, title: 'EA Play 2016 Live from the Novo Theatre', duration: 32 });
  });

  it('asks the plain question when the persisted one is refused', async () => {
    const fetchImplementation = fakeFetch([[persisted, fixture('twitch-badhash')], [plain, fixture('twitch-plain')]]);
    const result = await resolveTarget(target, { fetch: fetchImplementation });
    expect(fetchImplementation.calls).toHaveLength(2);
    expect(JSON.parse(fetchImplementation.calls[1].init.body).query).toContain('clip(slug: "FaintLightGullWholeWheat")');
    expect(result.items[0]).toMatchObject({ key: 'twitch:FaintLightGullWholeWheat:1080p', height: 1080 });
  });

  it('nothing without a token', async () => {
    const fetchImplementation = fakeFetch([[persisted, fixture('twitch-badhash')], [plain, { data: { clip: null } }]]);
    expect(await resolveTarget(target, { fetch: fetchImplementation })).toEqual({ items: [] });
  });
});

describe('Rutube', () => {
  const id = '3eac3b4561676c17df9132a9a1e62e3e';

  it('the HLS master, with the private key it was shared with', async () => {
    const fetchImplementation = fakeFetch([[/rutube\.ru\/api\/play\/options\/3eac3b4561676c17df9132a9a1e62e3e\/\?format=json&p=Secret_1$/, fixture('rutube')]]);
    const result = await resolveTarget({ provider: 'rutube', id, key: 'Secret_1' }, { fetch: fetchImplementation });
    expect(keysOf(result)).toEqual([`rutube:${id}:hls`, `rutube:${id}:thumbnail`]);
    expect(result.items[0]).toMatchObject({ format: 'hls', duration: 81, title: fixture('rutube').title });
  });

  it('protected with a DRM token, nothing for a video it won’t give', async () => {
    expect(await resolveTarget({ provider: 'rutube', id }, { fetch: fakeFetch([[/options/, { ...fixture('rutube'), drm_token: 'abc' }]]) })).toEqual({ items: [], protected: true });
    expect(await resolveTarget({ provider: 'rutube', id }, { fetch: fakeFetch([[/options/, () => answer({ detail: { languages: [] } }, { status: 404 })]]) })).toEqual({ items: [] });
  });
});

// ------------------------------------------------------------------------------------------------- resolveTarget
describe('resolveTarget', () => {
  it('a player’s file is one row, asked about nowhere', async () => {
    const [target] = targetsOf({ pageUrl: PAGE, hints: [{ provider: 'player', url: 'https://media.example.com/clip.webm', title: 'Clip', height: 480, thumbnail: 'https://media.example.com/poster.jpg' }] });
    const fetchImplementation = fakeFetch([]);
    const result = await resolveTarget(target, { fetch: fetchImplementation });
    expect(fetchImplementation).not.toHaveBeenCalled();
    expect(result.items).toEqual([{
      key: `player:${target.id}`, provider: 'player', kind: 'video', url: 'https://media.example.com/clip.webm', format: 'webm', title: 'Clip', thumbnail: 'https://media.example.com/poster.jpg',
      duration: 0, height: 480, width: 0, quality: '480p', headers: { Referer: PAGE }, sources: ['site'],
    }]);
  });

  it('never throws', async () => {
    const failing = vi.fn(async () => { throw new TypeError('Failed to fetch'); });
    for (const provider of ['vimeo', 'dailymotion', 'wistia', 'brightcove', 'jwplayer', 'kaltura', 'vidyard', 'streamable', 'loom', 'twitch', 'rutube']) {
      expect(await resolveTarget({ provider, id: 'x', account: '1', partner: '1' }, { fetch: failing }), provider).toEqual({ items: [] });
      expect(await resolveTarget({ provider, id: 'x' }, { fetch: fakeFetch([[/./, () => answer('<html>')]]) }), provider).toEqual({ items: [] });
    }
    expect(await resolveTarget(null, { fetch: failing })).toEqual({ items: [] });
    expect(await resolveTarget({ provider: 'toString' }, { fetch: failing })).toEqual({ items: [] });
    expect(await resolveTarget({ provider: 'vimeo', id: '1' })).toEqual({ items: [] });
    expect(await resolveTarget({ provider: 'player', url: 'https://example.com/page' })).toEqual({ items: [] });
  });
});

// ------------------------------------------------------------------------------------------------- pageHints
describe('pageHints', () => {
  afterEach(() => {
    document.title = '';
    document.head.innerHTML = '';
    document.body.innerHTML = '';
    delete window.videojs;
    delete window.jwplayer;
  });

  it('the embeds and players the page knows of', () => {
    document.head.innerHTML = `
      <meta property="og:video:secure_url" content="https://media.example.com/og.mp4">
      <meta property="og:video:type" content="video/mp4">
      <meta property="og:video:height" content="720">
      <meta name="twitter:player" content="https://player.vimeo.com/video/1234">
      <script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"VideoObject","name":"Graph video","contentUrl":"https://media.example.com/ld.mp4","embedUrl":"https://www.youtube.com/embed/abc","thumbnailUrl":["https://media.example.com/ld.jpg"],"duration":"PT2M"}]}</script>`;
    document.body.innerHTML = `
      <div class="wistia_embed wistia_async_2t267lavm8 videoFoam=true"></div>
      <video-js data-account="1752604059001" data-player="S13cJdUBz" data-embed="default" data-video-id="5550679964001"></video-js>
      <div data-video-jw-id="nPripu9l"></div>
      <img class="vidyard-player-embed" data-uuid="oTDMPlUv--51Th455G5u7Q">
      <script src="https://geo.dailymotion.com/player/xa1b2.js" data-video="x89eyek"></script>
      <iframe data-src="https://fast.wistia.net/embed/iframe/abcdefghij"></iframe>
      <video poster="https://media.example.com/poster.jpg" title="Own video"><source src="https://media.example.com/clip-720.mp4" type="video/mp4" size="720"></video>
      <script>kWidget.embed({ wid: '_1770401', entry_id: '0_58u8kme7' });</script>`;
    document.title = 'A page';
    window.videojs = { getPlayers: () => ({ one: { currentSources: () => [{ src: 'https://media.example.com/vjs.m3u8', type: 'application/x-mpegURL' }], poster: () => '' } }) };
    const playlists = [[{ mediaid: 'abcdEFGH' }], [{ title: 'Own JW', sources: [{ file: 'https://media.example.com/jw.mp4', type: 'video/mp4', label: '480p', height: 480 }] }]];
    window.jwplayer = (index) => (playlists[index] ? { getPlaylist: () => playlists[index] } : {});

    const hints = pageHints();
    expect(hints).toEqual(expect.arrayContaining([
      { provider: 'wistia', id: '2t267lavm8' },
      { provider: 'brightcove', account: '1752604059001', player: 'S13cJdUBz', embed: 'default', id: '5550679964001' },
      { provider: 'jwplayer', id: 'nPripu9l' },
      { provider: 'vidyard', id: 'oTDMPlUv--51Th455G5u7Q' },
      { provider: 'dailymotion', id: 'x89eyek' },
      { provider: 'embed', url: 'https://fast.wistia.net/embed/iframe/abcdefghij' },
      { provider: 'kaltura', partner: '1770401', id: '0_58u8kme7' },
      { provider: 'player', url: 'https://media.example.com/vjs.m3u8', mime: 'application/x-mpegURL', title: 'A page' },
      { provider: 'jwplayer', id: 'abcdEFGH' },
      { provider: 'player', url: 'https://media.example.com/jw.mp4', mime: 'video/mp4', title: 'Own JW', quality: '480p', height: 480 },
      { provider: 'player', url: 'https://media.example.com/clip-720.mp4', mime: 'video/mp4', title: 'Own video', thumbnail: 'https://media.example.com/poster.jpg', quality: '720', height: 720 },
      { provider: 'player', url: 'https://media.example.com/ld.mp4', mime: '', title: 'Graph video', thumbnail: 'https://media.example.com/ld.jpg', duration: 'PT2M' },
      { provider: 'embed', url: 'https://www.youtube.com/embed/abc' },
      { provider: 'player', url: 'https://media.example.com/og.mp4', mime: 'video/mp4', title: 'A page', height: 720, width: 0 },
      { provider: 'embed', url: 'https://player.vimeo.com/video/1234' },
    ]));
    expect(hints).toHaveLength(15);

    const targets = targetsOf({ pageUrl: PAGE, hints });
    expect(targets.map((target) => target.provider)).toEqual(expect.arrayContaining(['wistia', 'brightcove', 'jwplayer', 'vidyard', 'dailymotion', 'kaltura', 'vimeo', 'player']));
    expect(targets.find((target) => target.url === 'https://media.example.com/ld.mp4')).toMatchObject({ duration: 120, title: 'Graph video' });
  });

  it('keeps 50 hints at most and never throws', () => {
    document.body.innerHTML = Array.from({ length: 20 }, (unused, i) => `<video>${Array.from({ length: 5 }, (other, j) => `<source src="https://media.example.com/${i}-${j}.mp4">`).join('')}</video>`).join('');
    Object.defineProperty(window, 'videojs', { configurable: true, get() { throw new Error('blocked'); } });
    let hints;
    expect(() => { hints = pageHints(); }).not.toThrow();
    expect(hints).toHaveLength(50);
    expect(JSON.stringify(hints).length).toBeLessThanOrEqual(100000);
  });
});
