import { describe, it, expect, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pageHints, targetsOf, resolveTarget } from '../../utils/providers.js';

const textFixture = (name) => readFileSync(resolve(process.cwd(), 'tests/fixtures/providers', name), 'utf8');
const fixture = (name) => JSON.parse(textFixture(`${name}.json`));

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
const MUX_ID = 'a4nOgmxGWg6gULfcBbAa00gXyfcwPnAFldF8RdsNyk8M';
const SIGNED_CLOUDFLARE = `eyJhbGciOiJSUzI1NiJ9.${Buffer.from(JSON.stringify({ sub: '5d5bc37ffcf54c9b82e996823bffbb81', kid: 'k' })).toString('base64url')}.c2lnbmF0dXJl`;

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
      ['https://cdn.jwplayer.com/v2/playlists/Q352cyuc?format=json', { provider: 'jwplayer', id: 'Q352cyuc', playlist: true }],
      ['https://content.jwplatform.com/players/nPripu9l-ALJ3XQCI.js', { provider: 'jwplayer', id: 'nPripu9l' }],
      ['https://stream.mux.com/a4nOgmxGWg6gULfcBbAa00gXyfcwPnAFldF8RdsNyk8M.m3u8', { provider: 'mux', id: 'a4nOgmxGWg6gULfcBbAa00gXyfcwPnAFldF8RdsNyk8M' }],
      [
        'https://player.mux.com/a4nOgmxGWg6gULfcBbAa00gXyfcwPnAFldF8RdsNyk8M?metadata-video-title=Test%20video&playback-token=a.b.c',
        { provider: 'mux', id: 'a4nOgmxGWg6gULfcBbAa00gXyfcwPnAFldF8RdsNyk8M', token: 'a.b.c', title: 'Test video' },
      ],
      [
        'https://customer-m033z5x00ks6nunl.cloudflarestream.com/b236bde30eb07b9d01318940e5fc3eda/iframe',
        { provider: 'cloudflare', id: 'b236bde30eb07b9d01318940e5fc3eda', host: 'customer-m033z5x00ks6nunl.cloudflarestream.com' },
      ],
      ['https://iframe.videodelivery.net/5d5bc37ffcf54c9b82e996823bffbb81', { provider: 'cloudflare', id: '5d5bc37ffcf54c9b82e996823bffbb81', host: 'videodelivery.net' }],
      ['https://watch.cloudflarestream.com/5d5bc37ffcf54c9b82e996823bffbb81', { provider: 'cloudflare', id: '5d5bc37ffcf54c9b82e996823bffbb81', host: 'videodelivery.net' }],
      [
        'https://embed.cloudflarestream.com/embed/sdk.latest.js?video=5d5bc37ffcf54c9b82e996823bffbb81',
        { provider: 'cloudflare', id: '5d5bc37ffcf54c9b82e996823bffbb81', host: 'videodelivery.net' },
      ],
      [`https://iframe.videodelivery.net/${SIGNED_CLOUDFLARE}`, { provider: 'cloudflare', id: '5d5bc37ffcf54c9b82e996823bffbb81', token: SIGNED_CLOUDFLARE, host: 'videodelivery.net' }],
      [
        'https://iframe.mediadelivery.net/embed/113933/e73edec1-e381-4c8b-ae73-717a140e0924?autoplay=true',
        { provider: 'bunny', library: '113933', id: 'e73edec1-e381-4c8b-ae73-717a140e0924' },
      ],
      [
        'https://player.mediadelivery.net/play/113933/e73edec1-e381-4c8b-ae73-717a140e0924?token=abc123&expires=1700000000',
        { provider: 'bunny', library: '113933', id: 'e73edec1-e381-4c8b-ae73-717a140e0924', token: 'abc123', expires: '1700000000' },
      ],
      ['https://embed.api.video/vod/vi5fv44Hol1jFrCovyktAJS9', { provider: 'apivideo', id: 'vi5fv44Hol1jFrCovyktAJS9' }],
      [
        'https://vod.api.video/vod/vi5fv44Hol1jFrCovyktAJS9/token/8fd70443-d9f0-45d2-b01c-12c8cfc707c9/hls/manifest.m3u8',
        { provider: 'apivideo', id: 'vi5fv44Hol1jFrCovyktAJS9', token: '8fd70443-d9f0-45d2-b01c-12c8cfc707c9' },
      ],
    ];
    for (const [pageUrl, expected] of cases) expect(first(pageUrl), pageUrl).toEqual({ ...expected, referer: pageUrl });
  });

  it('leaves out pages that are no video', () => {
    for (const pageUrl of [
      'https://example.com/', 'https://vimeo.com/channels/staffpicks', 'https://streamable.com/login', 'https://www.dailymotion.com/',
      'https://players.brightcove.net/1/x_default/index.html', 'https://cdnapisec.kaltura.com/p/1770401/', 'javascript:alert(1)', 'not an address',
      'https://stream.mux.com/short.m3u8', 'https://iframe.videodelivery.net/not-a-video', 'https://iframe.mediadelivery.net/embed/113933/not-a-video',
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

  it('the hosts’ own hints, JW Player feeds, subtitles after the files, nothing taken from a known player’s frame', () => {
    const targets = targetsOf({
      pageUrl: PAGE,
      hints: [
        { provider: 'player', kind: 'subtitle', url: 'https://media.example.com/clip.en.vtt', title: 'Clip', language: 'en' },
        { provider: 'player', url: 'https://media.example.com/clip.mp4', title: 'Clip' },
        { provider: 'player', url: 'https://vod-progressive.akamaized.net/vimeo.mp4', frameUrl: 'https://player.vimeo.com/video/1234' },
        { provider: 'mux', id: MUX_ID, title: 'Mux', token: 'a.b.c', thumbnailToken: 'not a token', drm: true },
        { provider: 'cloudflare', id: SIGNED_CLOUDFLARE, host: 'customer-abc.cloudflarestream.com', title: 'Flare' },
        { provider: 'cloudflare', id: '5d5bc37ffcf54c9b82e996823bffbb81', host: 'evil.example.com' },
        { provider: 'cloudflare', id: 'not-a-video' },
        { provider: 'jwplayer', url: 'https://www.example.com/feed.json' },
        { provider: 'jwplayer', url: 'https://cdn.jwplayer.com/v2/playlists/Q352cyuc' },
        { provider: 'player', url: 'https://stream.mux.com/DS00Spx1CV902MCtPj5WknGlR102V5HFkDe.m3u8', title: 'From the page' },
        { provider: 'player', kind: 'subtitle', url: 'https://media.example.com/picture.png' },
      ],
    });
    expect(targets).toEqual([
      { provider: 'mux', id: MUX_ID, title: 'Mux', token: 'a.b.c', drm: true, referer: PAGE },
      { provider: 'cloudflare', id: '5d5bc37ffcf54c9b82e996823bffbb81', token: SIGNED_CLOUDFLARE, host: 'customer-abc.cloudflarestream.com', title: 'Flare', referer: PAGE },
      { provider: 'jwplayer', id: expect.stringMatching(/^[\da-f]{8}$/), feed: 'https://www.example.com/feed.json', referer: PAGE },
      { provider: 'jwplayer', id: 'Q352cyuc', playlist: true, referer: PAGE },
      { provider: 'mux', id: 'DS00Spx1CV902MCtPj5WknGlR102V5HFkDe', title: 'From the page', referer: PAGE },
      expect.objectContaining({ provider: 'player', url: 'https://media.example.com/clip.mp4', kind: 'video' }),
      { provider: 'player', id: expect.stringMatching(/^[\da-f]{8}$/), url: 'https://media.example.com/clip.en.vtt', kind: 'subtitle', format: 'vtt', title: 'Clip (English)', quality: 'en', referer: PAGE },
    ]);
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

  it('a JW Platform playlist: each media’s rows, also when the address names no single media', async () => {
    const tallerMaster = () => answer('#EXTM3U\n#EXT-X-STREAM-INF:RESOLUTION=1920x1080\nx.m3u8\n');
    const perMedia = (id) => ['404p', '270p', '180p', 'hls', 'thumbnail'].map((suffix) => `jwplayer:${id}:${suffix}`);
    for (const target of [{ provider: 'jwplayer', id: 'Q352cyuc', playlist: true }, { provider: 'jwplayer', id: 'Q352cyuc' }]) {
      const fetchImplementation = fakeFetch([[/\/v2\/playlists\/Q352cyuc\?page_limit=20$/, fixture('jwplayer-playlist')], [/\.m3u8$/, tallerMaster]]);
      const result = await resolveTarget(target, { fetch: fetchImplementation });
      expect(keysOf(result)).toEqual([...perMedia('XGW7EbhZ'), ...perMedia('EE2vw1vk')]);
      expect(result.items[5]).toMatchObject({ title: 'Holmes and Watson', duration: 135, url: 'https://cdn.jwplayer.com/videos/EE2vw1vk-PA9rXzRh.mp4', height: 404 });
      expect(result.items[3]).toMatchObject({ format: 'hls', url: 'https://cdn.jwplayer.com/manifests/XGW7EbhZ.m3u8', height: 1080 });
      expect(fetchImplementation.calls.some(({ url }) => url.includes('/v2/media/'))).toBe(!target.playlist);
    }
  });

  it('a feed of the page’s own (JSON), its addresses read against it, asked with the page as Referer', async () => {
    const [target] = targetsOf({ pageUrl: PAGE, hints: [{ provider: 'jwplayer', url: 'https://www.example.com/feeds/own.json' }] });
    const feed = {
      playlist: [{
        title: 'Own', image: '/own.jpg', duration: 61,
        sources: [{ file: '/videos/own-720.mp4', type: 'video/mp4', label: '720p HD' }, { file: '//cdn.example.com/own.m3u8' }, { file: '/videos/locked.mp4', drm: { widevine: {} } }],
        tracks: [{ file: 'captions/own.de.vtt', label: 'Deutsch', language: 'de' }, { file: '/sprites.vtt', kind: 'thumbnails' }],
      }],
    };
    const fetchImplementation = fakeFetch([[/feeds\/own\.json$/, feed]]);
    const result = await resolveTarget(target, { fetch: fetchImplementation });
    expect(keysOf(result)).toEqual(['720p', 'subtitle:de', 'thumbnail'].map((suffix) => `jwplayer:${target.id}-0:${suffix}`));
    expect(result.items[0]).toMatchObject({ url: 'https://www.example.com/videos/own-720.mp4', height: 720, title: 'Own', duration: 61, thumbnail: 'https://www.example.com/own.jpg', headers: { Referer: PAGE } });
    expect(result.items[1]).toMatchObject({ kind: 'subtitle', url: 'https://www.example.com/feeds/captions/own.de.vtt', format: 'vtt', title: 'Own (Deutsch)' });
    expect(fetchImplementation.calls[0].init).toEqual({ headers: { Referer: PAGE } });
  });

  it('an RSS feed: its items’ files, captions and pictures', async () => {
    const target = { provider: 'jwplayer', id: 'feed1234', feed: 'https://www.example.com/feed.rss', referer: PAGE };
    const fetchImplementation = fakeFetch([[/feed\.rss$/, () => answer(textFixture('jwplayer-feed.xml'))]]);
    const result = await resolveTarget(target, { fetch: fetchImplementation });
    expect(keysOf(result)).toEqual([
      'jwplayer:feed1234-0:720p', 'jwplayer:feed1234-0:360p', 'jwplayer:feed1234-0:subtitle:English', 'jwplayer:feed1234-0:thumbnail', 'jwplayer:Abc12345:hls', 'jwplayer:Abc12345:thumbnail',
    ]);
    expect(result.items[0]).toMatchObject({ title: 'Tom & Jerry', url: 'https://www.example.com/videos/tom-720.mp4', size: 5000000, duration: 95, thumbnail: 'https://www.example.com/pictures/tom.jpg' });
    expect(result.items[4]).toMatchObject({ title: 'Second & last', url: 'https://media.example.com/videos/second.m3u8', thumbnail: 'https://media.example.com/pictures/second.jpg' });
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

// ------------------------------------------------------------------------------------------------- Mux
describe('Mux', () => {
  const master = [
    '#EXTM3U',
    '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="English CC",LANGUAGE="en",URI="https://manifest.mux.com/subtitles/en.m3u8"',
    '#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720,SUBTITLES="subs"',
    'https://manifest.mux.com/rendition.m3u8',
  ].join('\n');

  it('the HLS master, its subtitles and the picture, asked with the page as Referer', async () => {
    const [target] = targetsOf({ pageUrl: PAGE, hints: [{ provider: 'mux', id: MUX_ID, title: 'Mux title' }] });
    const fetchImplementation = fakeFetch([
      [/stream\.mux\.com/, () => answer(master)],
      [/subtitles\/en\.m3u8$/, () => answer('#EXTM3U\n#EXTINF:60,\nen.vtt\n#EXT-X-ENDLIST\n')],
    ]);
    const result = await resolveTarget(target, { fetch: fetchImplementation });
    expect(keysOf(result)).toEqual(['hls', 'subtitle:en', 'thumbnail'].map((suffix) => `mux:${MUX_ID}:${suffix}`));
    expect(result.items[0]).toMatchObject({ url: `https://stream.mux.com/${MUX_ID}.m3u8`, format: 'hls', title: 'Mux title', thumbnail: `https://image.mux.com/${MUX_ID}/thumbnail.jpg`, headers: { Referer: PAGE } });
    expect(result.items[1]).toMatchObject({ url: 'https://manifest.mux.com/subtitles/en.vtt', format: 'vtt', title: 'Mux title (English CC)' });
    expect(fetchImplementation.calls[0].init).toEqual({ headers: { Referer: PAGE } });
  });

  it('a signed video: its token on the master, no picture without a token of its own', async () => {
    const fetchImplementation = fakeFetch([[/stream\.mux\.com/, () => answer(master)]]);
    const result = await resolveTarget({ provider: 'mux', id: MUX_ID, token: 'a.b.c' }, { fetch: fetchImplementation, pageUrl: PAGE });
    expect(keysOf(result)).toEqual([`mux:${MUX_ID}:hls`]);
    expect(result.items[0].url).toBe(`https://stream.mux.com/${MUX_ID}.m3u8?token=a.b.c`);
    const pictured = await resolveTarget({ provider: 'mux', id: MUX_ID, token: 'a.b.c', thumbnailToken: 'd.e.f' }, { fetch: fetchImplementation });
    expect(pictured.items.at(-1).url).toBe(`https://image.mux.com/${MUX_ID}/thumbnail.jpg?token=d.e.f`);
  });

  it('protected with DRM, nothing for a video it won’t give', async () => {
    const fetchImplementation = fakeFetch([[/stream\.mux\.com/, () => answer('#EXTM3U\n#EXT-X-SESSION-KEY:METHOD=SAMPLE-AES,URI="skd://x"\n')]]);
    expect(await resolveTarget({ provider: 'mux', id: MUX_ID, drm: true }, { fetch: fetchImplementation })).toEqual({ items: [], protected: true });
    expect(fetchImplementation).not.toHaveBeenCalled();
    expect(await resolveTarget({ provider: 'mux', id: MUX_ID }, { fetch: fetchImplementation })).toEqual({ items: [], protected: true });
    expect(await resolveTarget({ provider: 'mux', id: MUX_ID }, { fetch: fakeFetch([]) })).toEqual({ items: [] });
  });
});

// ------------------------------------------------------------------------------------------------- Cloudflare Stream
describe('Cloudflare Stream', () => {
  it('the HLS and DASH manifests and the picture, from the customer’s own host', async () => {
    const id = 'b236bde30eb07b9d01318940e5fc3eda', host = 'customer-m033z5x00ks6nunl.cloudflarestream.com';
    const fetchImplementation = fakeFetch([[/manifest\/video\.m3u8$/, () => answer(textFixture('cloudflare.m3u8'))]]);
    const result = await resolveTarget({ provider: 'cloudflare', id, host, title: 'Flare', referer: PAGE }, { fetch: fetchImplementation });
    expect(keysOf(result)).toEqual(['hls', 'dash', 'thumbnail'].map((suffix) => `cloudflare:${id}:${suffix}`));
    expect(result.items.map((item) => item.url)).toEqual([
      `https://${host}/${id}/manifest/video.m3u8`, `https://${host}/${id}/manifest/video.mpd`, `https://${host}/${id}/thumbnails/thumbnail.jpg`,
    ]);
    expect(result.items[1]).toMatchObject({ kind: 'video', format: 'dash', title: 'Flare', headers: { Referer: PAGE } });
  });

  it('a signed video is asked by its token', async () => {
    const fetchImplementation = fakeFetch([[/manifest\/video\.m3u8$/, () => answer(textFixture('cloudflare.m3u8'))]]);
    const result = await resolveTarget({ provider: 'cloudflare', id: '5d5bc37ffcf54c9b82e996823bffbb81', token: SIGNED_CLOUDFLARE, host: 'videodelivery.net' }, { fetch: fetchImplementation });
    expect(result.items[0]).toMatchObject({ key: 'cloudflare:5d5bc37ffcf54c9b82e996823bffbb81:hls', url: `https://videodelivery.net/${SIGNED_CLOUDFLARE}/manifest/video.m3u8` });
    expect(await resolveTarget({ provider: 'cloudflare', id: '5d5bc37ffcf54c9b82e996823bffbb81' }, { fetch: fakeFetch([]) })).toEqual({ items: [] });
  });
});

// ------------------------------------------------------------------------------------------------- Bunny Stream
describe('Bunny Stream', () => {
  const id = 'e73edec1-e381-4c8b-ae73-717a140e0924';
  const embedUrl = `https://iframe.mediadelivery.net/embed/113933/${id}`;
  const base = `https://vz-d4aded98-bdb.b-cdn.net/${id}`;

  it('the embed page’s files (the original first of its kind), the HLS master when taller, captions and picture, fetched with the embed as Referer', async () => {
    const fetchImplementation = fakeFetch([
      [(url) => url === embedUrl, () => answer(textFixture('bunny.html'))],
      [(url, init) => url.endsWith('/original') && init.method === 'HEAD', () => ({ ok: true, status: 200, headers: new Headers({ 'content-length': '7340032' }) })],
      [/playlist\.m3u8$/, () => answer('#EXTM3U\n#EXT-X-STREAM-INF:RESOLUTION=720x1280\n720p/video.m3u8\n')],
    ]);
    const result = await resolveTarget({ provider: 'bunny', library: '113933', id, referer: PAGE }, { fetch: fetchImplementation });
    expect(keysOf(result)).toEqual(['360p', 'video', 'hls', 'subtitle:en', 'thumbnail'].map((suffix) => `bunny:${id}:${suffix}`));
    expect(result.items.map((item) => item.url)).toEqual([`${base}/play_360p.mp4`, `${base}/original`, `${base}/playlist.m3u8`, `${base}/captions/EN.vtt`, `${base}/thumbnail.jpg`]);
    expect(result.items[1]).toMatchObject({ size: 7340032, title: 'mistress morgana (3).mp4', duration: 7 });
    expect(result.items[2]).toMatchObject({ height: 1280 });
    expect(result.items.every((item) => item.headers.Referer === embedUrl)).toBe(true);
    expect(fetchImplementation.calls[0].init).toEqual({ headers: { Referer: PAGE } });
    expect(fetchImplementation.calls.slice(1).every(({ init }) => init.headers.Referer === embedUrl)).toBe(true);
  });

  it('protected with DRM, nothing when the embed page is refused', async () => {
    const locked = textFixture('bunny.html').replace('isEntDrm = false', 'isEntDrm = true');
    expect(await resolveTarget({ provider: 'bunny', library: '113933', id }, { fetch: fakeFetch([[/mediadelivery/, () => answer(locked)]]) })).toEqual({ items: [], protected: true });
    expect(await resolveTarget({ provider: 'bunny', library: '113933', id }, { fetch: fakeFetch([]) })).toEqual({ items: [] });
  });
});

// ------------------------------------------------------------------------------------------------- api.video
describe('api.video', () => {
  it('the uploaded MP4, the HLS master, its subtitles and the picture', async () => {
    const base = 'https://vod.api.video/vod/vi5fv44Hol1jFrCovyktAJS9';
    const fetchImplementation = fakeFetch([
      [/player\.json$/, fixture('apivideo')],
      [/hls\/manifest\.m3u8$/, () => answer(textFixture('apivideo.m3u8'))],
      [/hls\/fr\.m3u8$/, () => answer('#EXTM3U\n#EXTINF:30,\n../captions/fr.vtt\n#EXT-X-ENDLIST\n')],
    ]);
    const result = await resolveTarget({ provider: 'apivideo', id: 'vi5fv44Hol1jFrCovyktAJS9' }, { fetch: fetchImplementation });
    expect(keysOf(result)).toEqual(['video', 'hls', 'subtitle:fr', 'thumbnail'].map((suffix) => `apivideo:vi5fv44Hol1jFrCovyktAJS9:${suffix}`));
    expect(result.items.map((item) => item.url)).toEqual([`${base}/mp4/source.mp4`, `${base}/hls/manifest.m3u8`, `${base}/captions/fr.vtt`, `${base}/thumbnail.jpg`]);
    expect(result.items[2]).toMatchObject({ title: 'test subtitles (français)', format: 'vtt' });
    expect(result.items[1]).toMatchObject({ height: 320 });
  });

  it('a private video is asked with its token; nothing for one it won’t give', async () => {
    const fetchImplementation = fakeFetch([[/player\.json$/, fixture('apivideo')]]);
    const result = await resolveTarget({ provider: 'apivideo', id: 'vi5fv44Hol1jFrCovyktAJS9', token: 'secret-1' }, { fetch: fetchImplementation });
    expect(fetchImplementation.calls[0].url).toBe('https://vod.api.video/vod/vi5fv44Hol1jFrCovyktAJS9/token/secret-1/player.json');
    expect(result.items[0].url).toBe('https://vod.api.video/vod/vi5fv44Hol1jFrCovyktAJS9/token/secret-1/mp4/source.mp4');
    expect(await resolveTarget({ provider: 'apivideo', id: 'vi5fv44Hol1jFrCovyktAJS9' }, { fetch: fakeFetch([]) })).toEqual({ items: [] });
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
    for (const provider of ['vimeo', 'dailymotion', 'wistia', 'brightcove', 'jwplayer', 'kaltura', 'vidyard', 'streamable', 'loom', 'twitch', 'rutube', 'mux', 'cloudflare', 'bunny', 'apivideo']) {
      expect(await resolveTarget({ provider, id: 'x', account: '1', partner: '1' }, { fetch: failing }), provider).toEqual({ items: [] });
      expect(await resolveTarget({ provider, id: 'x' }, { fetch: fakeFetch([[/./, () => answer('<html>')]]) }), provider).toEqual({ items: [] });
    }
    expect(await resolveTarget(null, { fetch: failing })).toEqual({ items: [] });
    expect(await resolveTarget({ provider: 'toString' }, { fetch: failing })).toEqual({ items: [] });
    expect(await resolveTarget({ provider: 'vimeo', id: '1' })).toEqual({ items: [] });
    expect(await resolveTarget({ provider: 'player', url: 'https://example.com/page' })).toEqual({ items: [] });
  });

  it('a player’s subtitle track is a subtitle row', async () => {
    const [target] = targetsOf({ pageUrl: PAGE, hints: [{ provider: 'player', kind: 'subtitle', url: 'https://media.example.com/clip.fr.srt', title: 'Clip', language: 'fr' }] });
    const result = await resolveTarget(target, { fetch: fakeFetch([]) });
    expect(result.items).toEqual([{
      key: `player:${target.id}`, provider: 'player', kind: 'subtitle', url: 'https://media.example.com/clip.fr.srt', format: 'srt', title: 'Clip (French)', duration: 0, height: 0, width: 0,
      quality: 'fr', headers: { Referer: PAGE }, sources: ['site'],
    }]);
  });
});

// ------------------------------------------------------------------------------------------------- pageHints
describe('pageHints', () => {
  const globals = [];
  const setGlobals = (values) => {
    globals.push(...Object.keys(values));
    Object.assign(window, values);
  };

  afterEach(() => {
    document.title = '';
    document.head.innerHTML = '';
    document.body.innerHTML = '';
    delete window.videojs;
    delete window.jwplayer;
    for (const name of globals.splice(0)) delete window[name];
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

  it('JW Player: a player set up but not started, setups in the page’s scripts, its captions, its JW Platform embeds', () => {
    document.title = 'Videos';
    document.body.innerHTML = `
      <script src="https://content.jwplatform.com/players/nPripu9l-ALJ3XQCI.js"></script>
      <script>jwplayer("box").setup({ "playlist": "https://cdn.jwplayer.com/v2/playlists/Q352cyuc", "width": "100%" });</script>
      <script>
        jwplayer('other').setup({
          file: 'https:\\/\\/media.example.com\\/b.m3u8', image: "https://media.example.com/b.jpg", title: 'Set up', // a comment
          tracks: [{ file: 'https://media.example.com/b.fr.srt', label: 'Français', kind: 'captions' }], autostart: false,
        });
        jwplayer('third').setup({ file: base + '/c.mp4', sources: [{ file: "https://media.example.com/c-720.mp4" }], title: titleOf() });
      </script>`;
    const config = {
      playlist: [{
        title: 'Configured', image: 'https://media.example.com/a.jpg',
        sources: [{ file: 'https://media.example.com/a-1080.mp4', label: '1080p HD' }, { file: 'https://media.example.com/a-360.mp4', label: '360p', type: 'video/mp4' }],
        tracks: [{ file: 'https://media.example.com/a.en.vtt', label: 'English', kind: 'captions' }, { file: 'https://media.example.com/sprites.vtt', kind: 'thumbnails' }],
      }],
    };
    window.jwplayer = (index) => (index === 0 ? { getPlaylist: () => [], getConfig: () => config } : {});
    const hints = pageHints();
    expect(hints).toEqual(expect.arrayContaining([
      { provider: 'embed', url: 'https://content.jwplatform.com/players/nPripu9l-ALJ3XQCI.js' },
      { provider: 'jwplayer', url: 'https://cdn.jwplayer.com/v2/playlists/Q352cyuc' },
      { provider: 'player', url: 'https://media.example.com/a-1080.mp4', mime: '', title: 'Configured', quality: '1080p HD', height: 1080, thumbnail: 'https://media.example.com/a.jpg' },
      { provider: 'player', url: 'https://media.example.com/a-360.mp4', mime: 'video/mp4', title: 'Configured', quality: '360p', height: 360, thumbnail: 'https://media.example.com/a.jpg' },
      { provider: 'player', kind: 'subtitle', url: 'https://media.example.com/a.en.vtt', title: 'Configured', label: 'English' },
      { provider: 'player', url: 'https://media.example.com/b.m3u8', mime: '', title: 'Set up', quality: '', height: 0, thumbnail: 'https://media.example.com/b.jpg' },
      { provider: 'player', kind: 'subtitle', url: 'https://media.example.com/b.fr.srt', title: 'Set up', label: 'Français' },
      { provider: 'player', url: 'https://media.example.com/c-720.mp4', mime: '', title: 'Videos', quality: '', height: 0 },
    ]));
    expect(hints.some((hint) => /sprites/.test(hint.url))).toBe(false);
    expect(hints).toHaveLength(8);
  });

  it('Video.js: the old list of players, their text tracks, data-setup and <video-js> tracks', () => {
    document.title = 'Videos';
    document.body.innerHTML = `
      <video-js data-setup='{"sources":[{"src":"https://media.example.com/setup.m3u8","type":"application/x-mpegURL"}],"poster":"https://media.example.com/setup.jpg"}'>
        <track kind="captions" src="https://media.example.com/setup.en.vtt" srclang="en" label="English">
      </video-js>`;
    const tracks = { length: 2, 0: { kind: 'subtitles', src: 'https://media.example.com/old.de.vtt', language: 'de', label: 'Deutsch' }, 1: { kind: 'metadata', src: 'https://media.example.com/chapters.vtt' } };
    const old = {
      currentSrc: () => 'https://media.example.com/old.mp4', currentType: () => 'video/mp4', src: () => 'https://media.example.com/old.mp4', poster: () => 'https://media.example.com/old.jpg',
      remoteTextTracks: () => tracks, qualityLevels: () => ({ length: 1, 0: { id: '0', label: '720p', height: 720, width: 1280 } }),
    };
    window.videojs = { players: { old } };
    const hints = pageHints();
    expect(hints).toEqual([
      { provider: 'player', url: 'https://media.example.com/old.mp4', mime: 'video/mp4', title: 'Videos', thumbnail: 'https://media.example.com/old.jpg' },
      { provider: 'player', kind: 'subtitle', url: 'https://media.example.com/old.de.vtt', title: 'Videos', language: 'de', label: 'Deutsch' },
      { provider: 'player', kind: 'subtitle', url: 'https://media.example.com/setup.en.vtt', title: 'Videos', language: 'en', label: 'English' },
      { provider: 'player', url: 'https://media.example.com/setup.m3u8', mime: 'application/x-mpegURL', title: 'Videos', thumbnail: 'https://media.example.com/setup.jpg' },
    ]);
  });

  it('Plyr: YouTube and Vimeo embeds, its config’s title, a player’s source', () => {
    document.title = 'Videos';
    document.body.innerHTML = `
      <div data-plyr-provider="youtube" data-plyr-embed-id="bTqVqk7FSmY"></div>
      <div data-plyr-provider="vimeo" data-plyr-embed-id="76979871"></div>
      <video data-plyr-config='{"title":"Plyr title"}' data-poster="https://media.example.com/plyr.jpg"><source src="https://media.example.com/plyr-576.mp4" type="video/mp4" size="576"></video>
      <div class="plyr"></div>`;
    document.querySelector('.plyr').plyr = { source: 'https://media.example.com/plyr-set.mp4', config: { title: 'Set' } };
    expect(pageHints()).toEqual([
      { provider: 'embed', url: 'https://www.youtube.com/embed/bTqVqk7FSmY' },
      { provider: 'embed', url: 'https://player.vimeo.com/video/76979871' },
      { provider: 'player', url: 'https://media.example.com/plyr-set.mp4', title: 'Set' },
      { provider: 'player', url: 'https://media.example.com/plyr-576.mp4', mime: 'video/mp4', title: 'Plyr title', thumbnail: 'https://media.example.com/plyr.jpg', quality: '576', height: 576 },
    ]);
  });

  it('the players’ own objects: registries, globals, Shaka’s UI', () => {
    document.title = 'Videos';
    document.body.innerHTML = '<video id="shaka"></video><video id="locked"></video>';
    document.querySelector('#shaka').ui = { getControls: () => ({ getPlayer: () => ({ getAssetUri: () => 'https://media.example.com/shaka.mpd', drmInfo: () => null }) }) };
    document.querySelector('#locked').ui = { getControls: () => ({ getPlayer: () => ({ getAssetUri: () => 'https://media.example.com/locked.mpd', drmInfo: () => ({ keySystem: 'com.widevine.alpha' }) }) }) };
    setGlobals({
      THEOplayer: { players: [{ source: { sources: [{ src: 'https://media.example.com/theo.m3u8', type: 'application/x-mpegurl' }], poster: 'https://media.example.com/theo.jpg', metadata: { title: 'Theo' } } }] },
      bitmovinPlayer: {
        getConfig: () => ({}),
        getSource: () => ({
          title: 'Bitmovin', hls: 'https://media.example.com/bitmovin.m3u8', dash: 'https://media.example.com/bitmovin.mpd', poster: 'https://media.example.com/bitmovin.jpg',
          progressive: [{ url: 'https://media.example.com/bitmovin.mp4', type: 'video/mp4', label: '1080p' }],
        }),
      },
      hls: { loadSource() {}, url: 'https://media.example.com/hlsjs.m3u8' },
      dashPlayer: { attachSource() {}, getSource: () => 'https://media.example.com/dashjs.mpd' },
      clappr: { options: { source: 'https://media.example.com/clappr.mp4', poster: 'https://media.example.com/clappr.jpg', height: 360 } },
      flowplayer: Object.assign(() => {}, { instances: [{ conf: { clip: { title: 'Flow', sources: [{ type: 'application/x-mpegurl', src: 'https://media.example.com/flow.m3u8' }] } } }] }),
      Artplayer: {
        instances: [{
          option: {
            url: 'https://media.example.com/art.mp4', poster: 'https://media.example.com/art.jpg', quality: [{ html: '480P', url: 'https://media.example.com/art-480.mp4' }],
            subtitle: { url: 'https://media.example.com/art.srt' },
          },
        }],
      },
      dp: {
        options: { video: { url: 'https://media.example.com/dp.m3u8', type: 'hls', pic: 'https://media.example.com/dp.jpg', quality: [{ name: '1080P', url: 'https://media.example.com/dp-1080.m3u8', type: 'hls' }] } },
        video: document.createElement('video'),
      },
      player: { config: { url: 'https://media.example.com/xg.mp4' } },
      mejs: { players: { mep_0: { media: { getSrc: () => 'https://media.example.com/mejs.mp3' } } } },
      youtubePlayer: { getVideoUrl: () => 'https://www.youtube.com/watch?v=bTqVqk7FSmY' },
      settings: { video: { width: 640, autoplay: true }, url: 'https://www.example.com/' },
    });
    const hints = pageHints();
    const thumbnails = (name) => ({ thumbnail: `https://media.example.com/${name}.jpg` });
    expect(hints).toEqual(expect.arrayContaining([
      { provider: 'player', url: 'https://media.example.com/theo.m3u8', mime: 'application/x-mpegurl', title: 'Theo', ...thumbnails('theo') },
      { provider: 'player', url: 'https://media.example.com/bitmovin.m3u8', mime: 'application/x-mpegURL', title: 'Bitmovin', ...thumbnails('bitmovin') },
      { provider: 'player', url: 'https://media.example.com/bitmovin.mpd', mime: 'application/dash+xml', title: 'Bitmovin', ...thumbnails('bitmovin') },
      { provider: 'player', url: 'https://media.example.com/bitmovin.mp4', mime: 'video/mp4', title: 'Bitmovin', quality: '1080p', height: 1080, ...thumbnails('bitmovin') },
      { provider: 'player', url: 'https://media.example.com/hlsjs.m3u8', mime: 'application/x-mpegURL', title: 'Videos' },
      { provider: 'player', url: 'https://media.example.com/dashjs.mpd', mime: 'application/dash+xml', title: 'Videos' },
      { provider: 'player', url: 'https://media.example.com/clappr.mp4', mime: '', title: 'Videos', ...thumbnails('clappr') },
      { provider: 'player', url: 'https://media.example.com/flow.m3u8', mime: 'application/x-mpegurl', title: 'Flow' },
      { provider: 'player', url: 'https://media.example.com/art.mp4', mime: '', title: 'Videos', ...thumbnails('art') },
      { provider: 'player', url: 'https://media.example.com/art-480.mp4', mime: '', title: 'Videos', quality: '480P', height: 480, ...thumbnails('art') },
      { provider: 'player', kind: 'subtitle', url: 'https://media.example.com/art.srt', title: 'Videos' },
      { provider: 'player', url: 'https://media.example.com/dp.m3u8', mime: 'hls', title: 'Videos', ...thumbnails('dp') },
      { provider: 'player', url: 'https://media.example.com/dp-1080.m3u8', mime: 'hls', title: 'Videos', quality: '1080P', height: 1080, ...thumbnails('dp') },
      { provider: 'player', url: 'https://media.example.com/xg.mp4', mime: '', title: 'Videos' },
      { provider: 'player', url: 'https://media.example.com/mejs.mp3', title: 'Videos' },
      { provider: 'embed', url: 'https://www.youtube.com/watch?v=bTqVqk7FSmY' },
      { provider: 'player', url: 'https://media.example.com/shaka.mpd', title: 'Videos' },
    ]));
    expect(hints).toHaveLength(17);
  });

  it('the players’ custom elements: Mux, Vidstack, <hls-video>, Cloudflare’s <stream>', () => {
    document.title = 'Videos';
    document.body.innerHTML = `
      <mux-player playback-id="${MUX_ID}" metadata-video-title="Mux title"></mux-player>
      <mux-player playback-id="DS00Spx1CV902MCtPj5WknGlR102V5HFkDe?token=a.b.c" thumbnail-token="d.e.f"></mux-player>
      <media-player src="youtube/bTqVqk7FSmY"></media-player>
      <media-player title="Vidstack" src='[{"src":"https://media.example.com/vidstack-720.mp4","type":"video/mp4","height":720}]'></media-player>
      <hls-video src="https://media.example.com/live/stream"></hls-video>
      <stream src="5d5bc37ffcf54c9b82e996823bffbb81" title="Flare"></stream>`;
    expect(pageHints()).toEqual([
      { provider: 'cloudflare', id: '5d5bc37ffcf54c9b82e996823bffbb81', title: 'Flare' },
      { provider: 'mux', id: MUX_ID, title: 'Mux title' },
      { provider: 'mux', id: 'DS00Spx1CV902MCtPj5WknGlR102V5HFkDe', title: 'Videos', token: 'a.b.c', thumbnailToken: 'd.e.f' },
      { provider: 'embed', url: 'https://www.youtube.com/embed/bTqVqk7FSmY' },
      { provider: 'player', url: 'https://media.example.com/vidstack-720.mp4', mime: 'video/mp4', title: 'Vidstack', height: 720 },
      { provider: 'player', url: 'https://media.example.com/live/stream', mime: 'application/x-mpegURL', title: 'Videos' },
    ]);
  });

  it('the page’s markup and metadata: data attributes, flashvars, every og:video, JSON-LD audio, addresses in its scripts', () => {
    document.head.innerHTML = `
      <meta property="og:video" content="https://media.example.com/og-1.mp4">
      <meta property="og:video:type" content="video/mp4">
      <meta property="og:video:width" content="1280">
      <meta property="og:video:height" content="720">
      <meta property="og:video" content="https://www.example.com/embed/9">
      <meta property="og:video:type" content="text/html">
      <meta property="og:audio" content="https://media.example.com/og.mp3">
      <meta property="og:audio:type" content="audio/mpeg">
      <meta name="twitter:player:stream" content="https://media.example.com/twitter.mp4">
      <meta name="twitter:player:stream:content_type" content="video/mp4">
      <script type="application/ld+json">{"@type":"AudioObject","name":"Podcast","contentUrl":["https://media.example.com/pod.mp3","https://media.example.com/pod.ogg"]}</script>`;
    document.body.innerHTML = String.raw`
      <div class="video-player" data-hls-url="https://media.example.com/data.m3u8" data-title="Data title"></div>
      <div class="player" data-src="https://media.example.com/lazy.mp4"></div>
      <div class="player" data-src="https://www.example.com/page"></div>
      <div data-video-url="https://player.vimeo.com/video/555"></div>
      <video data-sources='[{"src":"https://media.example.com/li-540.mp4","type":"video/mp4","label":"540p"}]'></video>
      <object data="player.swf"><param name="flashvars" value="file=https://media.example.com/flash.mp4&image=x.jpg"></object>
      <script>var config = { hls: "https:\/\/media.example.com\/inline\/master.m3u8?token=1\u0026x=2", poster: 'https://media.example.com/inline.jpg' };</script>
      <script type="text/template"><video src="https://media.example.com/template.mp4"></video></script>`;
    document.title = 'Videos';
    const hints = pageHints();
    expect(hints).toEqual(expect.arrayContaining([
      { provider: 'player', url: 'https://media.example.com/data.m3u8', mime: 'application/x-mpegURL', title: 'Data title' },
      { provider: 'player', url: 'https://media.example.com/lazy.mp4', mime: '', title: 'Videos' },
      { provider: 'embed', url: 'https://player.vimeo.com/video/555' },
      { provider: 'player', url: 'https://media.example.com/li-540.mp4', mime: 'video/mp4', title: 'Videos', quality: '540p', height: 540 },
      { provider: 'player', url: 'https://media.example.com/flash.mp4', title: 'Videos', mime: '' },
      { provider: 'player', url: 'https://media.example.com/og-1.mp4', mime: 'video/mp4', title: 'Videos', height: 720, width: 1280 },
      { provider: 'embed', url: 'https://www.example.com/embed/9' },
      { provider: 'player', url: 'https://media.example.com/og.mp3', mime: 'audio/mpeg', title: 'Videos', height: 0, width: 0 },
      { provider: 'player', url: 'https://media.example.com/twitter.mp4', mime: 'video/mp4', title: 'Videos' },
      { provider: 'player', url: 'https://media.example.com/pod.mp3', mime: '', title: 'Podcast' },
      { provider: 'player', url: 'https://media.example.com/pod.ogg', mime: '', title: 'Podcast' },
      { provider: 'player', url: 'https://media.example.com/inline/master.m3u8?token=1&x=2', title: 'Videos' },
    ]));
    expect(hints.some((hint) => /example\.com\/page|template/.test(hint.url))).toBe(false);
    expect(hints).toHaveLength(12);
  });
});
