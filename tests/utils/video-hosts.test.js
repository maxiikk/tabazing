import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { JSDOM } from 'jsdom';
import { pageHints, targetsOf, resolveTarget } from '../../utils/video-hosts.js';
import { siteItem } from '../../utils/media-sites.js';

const fixtureText = (name) => readFileSync(resolve(process.cwd(), 'tests/fixtures/video-hosts', name), 'utf8');
const fixture = (name) => JSON.parse(fixtureText(name));

/** A response: text (an object as JSON), at an address after redirects when `url` is given. */
function answer(body, { status = 200, url } = {}) {
  const value = typeof body === 'string' ? body : JSON.stringify(body);
  return { ok: status >= 200 && status < 300, status, ...(url ? { url } : {}), headers: { get: () => null }, text: async () => value };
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

/** What pageFetch() answers: the body already read. */
const pageAnswer = (body, status = 200) => ({ ok: status === 200, status, url: '', headers: {}, text: typeof body === 'string' ? body : JSON.stringify(body) });

async function resolvePage(pageUrl, routes, { frameUrls = [], hints = [], pageFetch } = {}) {
  const [target] = targetsOf({ pageUrl, frameUrls, hints });
  const fetch = fakeFetch(routes);
  const result = await resolveTarget(target, { fetch, pageFetch, pageUrl });
  return { target, fetch, ...result };
}
const keys = (items) => items.map((item) => item.key);
const expectSiteItems = (items) => {
  for (const item of items) {
    const checked = siteItem(item);
    expect(checked, item.key).not.toBeNull();
    expect(checked).toMatchObject({ key: item.key, url: item.url, format: item.format, kind: item.kind });
  }
};

// ------------------------------------------------------------------------------------------------- targets
describe('targetsOf', () => {
  const only = (pageUrl, frameUrls = []) => targetsOf({ pageUrl, frameUrls });
  const strip = ({ frameUrl, ...target }) => target;

  it('reads the pages and embeds of every site', () => {
    const cases = [
      ['https://www.twitch.tv/videos/635475444', { provider: 'twitch', id: 'v635475444', video: '635475444' }],
      ['https://www.twitch.tv/riotgames/v/635475444', { provider: 'twitch', id: 'v635475444', video: '635475444' }],
      ['https://m.twitch.tv/riotgames/video/635475444', { provider: 'twitch', id: 'v635475444', video: '635475444' }],
      ['https://www.twitch.tv/riotgames/schedule?vodID=635475444', { provider: 'twitch', id: 'v635475444', video: '635475444' }],
      ['https://player.twitch.tv/?video=v635475444&parent=example.com', { provider: 'twitch', id: 'v635475444', video: '635475444' }],
      ['https://www.twitch.tv/RiotGames', { provider: 'twitch', id: 'live-riotgames', channel: 'riotgames' }],
      ['https://player.twitch.tv/?channel=riotgames&parent=example.com', { provider: 'twitch', id: 'live-riotgames', channel: 'riotgames' }],
      ['https://kick.com/xqc/videos/01a22e69-2b30-77b4-bd96-cf08a2bb583a', { provider: 'kick', id: '01a22e69-2b30-77b4-bd96-cf08a2bb583a', video: '01a22e69-2b30-77b4-bd96-cf08a2bb583a' }],
      ['https://kick.com/spreen/clips/clip_01J8RGZRKHXHXXKJEHGRM932A5', { provider: 'kick', id: 'clip_01J8RGZRKHXHXXKJEHGRM932A5', clip: 'clip_01J8RGZRKHXHXXKJEHGRM932A5' }],
      ['https://kick.com/spreen?clip=clip_01J8RGZRKHXHXXKJEHGRM932A5', { provider: 'kick', id: 'clip_01J8RGZRKHXHXXKJEHGRM932A5', clip: 'clip_01J8RGZRKHXHXXKJEHGRM932A5' }],
      ['https://kick.com/xQc', { provider: 'kick', id: 'live-xqc', channel: 'xqc' }],
      ['https://player.kick.com/xqc', { provider: 'kick', id: 'live-xqc', channel: 'xqc' }],
      ['https://odysee.com/@BrodieRobertson:5/apple-is-tracking-everything-you-do-on:e', {
        provider: 'odysee', id: '@BrodieRobertson#5/apple-is-tracking-everything-you-do-on#e', uri: 'lbry://@BrodieRobertson#5/apple-is-tracking-everything-you-do-on#e',
      }],
      ['https://odysee.com/$/embed/apple-is-tracking-everything-you-do-on/e6b46b4ae2bb25c67915dad71ac5d202e47dba25', {
        provider: 'odysee', id: 'apple-is-tracking-everything-you-do-on:e6b46b4ae2bb25c67915dad71ac5d202e47dba25',
        uri: 'lbry://apple-is-tracking-everything-you-do-on:e6b46b4ae2bb25c67915dad71ac5d202e47dba25',
      }],
      ['https://rumble.com/embed/v5ldrnu/?pub=4', { provider: 'rumble', id: 'v5ldrnu', embed: 'v5ldrnu' }],
      ['https://rumble.com/embed/u3.v5ldrnu/', { provider: 'rumble', id: 'v5ldrnu', embed: 'v5ldrnu' }],
      ['https://rumble.com/v5n2rlo-wmar-2-news-latest-headlines.html?mref=x', { provider: 'rumble', id: 'v5n2rlo-wmar-2-news-latest-headlines', url: 'https://rumble.com/v5n2rlo-wmar-2-news-latest-headlines.html' }],
      ['https://bsky.app/profile/bsky.app/post/3l3vgf77uco2g', { provider: 'bluesky', id: '3l3vgf77uco2g', handle: 'bsky.app' }],
      ['https://bsky.app/profile/did:plc:z72i7hdynmk6r22z27h6tvur/post/3l3vgf77uco2g', { provider: 'bluesky', id: '3l3vgf77uco2g', handle: 'did:plc:z72i7hdynmk6r22z27h6tvur' }],
      ['https://www.pinterest.com/pin/664281013778109217/', { provider: 'pinterest', id: '664281013778109217' }],
      ['https://de.pinterest.co.uk/pin/origami--664281013778109217/', { provider: 'pinterest', id: '664281013778109217' }],
      ['https://imgur.com/A61SaA1', { provider: 'imgur', id: 'A61SaA1', type: 'media' }],
      ['https://i.imgur.com/A61SaA1.mp4', { provider: 'imgur', id: 'A61SaA1', type: 'media' }],
      ['https://imgur.com/a/iX265HX', { provider: 'imgur', id: 'iX265HX', type: 'album' }],
      ['https://imgur.com/gallery/funny-cats-iX265HX', { provider: 'imgur', id: 'iX265HX', type: 'gallery' }],
      ['https://imgur.com/t/funny/iX265HX', { provider: 'imgur', id: 'iX265HX', type: 'gallery' }],
      ['https://coub.com/view/5u5n1', { provider: 'coub', id: '5u5n1' }],
      ['https://coub.com/embed/5u5n1?muted=false', { provider: 'coub', id: '5u5n1' }],
      ['https://archive.org/details/Cops1922', { provider: 'archive', id: 'Cops1922', identifier: 'Cops1922' }],
      ['https://archive.org/details/Cops1922/Cops%20v2.mp4', { provider: 'archive', id: 'Cops1922/Cops v2.mp4', identifier: 'Cops1922', file: 'Cops v2.mp4' }],
      ['https://www.ted.com/talks/candace_parker_how_to_break_down_barriers_and_not_accept_limits?language=en', { provider: 'ted', id: 'candace_parker_how_to_break_down_barriers_and_not_accept_limits' }],
      ['https://embed.ted.com/talks/lang/fr/candace_parker', { provider: 'ted', id: 'candace_parker' }],
      ['https://www.bitchute.com/video/UGlrF9o9b-Q/', { provider: 'bitchute', id: 'UGlrF9o9b-Q' }],
      ['https://old.bitchute.com/embed/UGlrF9o9b-Q/', { provider: 'bitchute', id: 'UGlrF9o9b-Q' }],
      ['https://9gag.com/gag/ae5Ag7B', { provider: 'ninegag', id: 'ae5Ag7B' }],
    ];
    for (const [url, target] of cases) expect(only(url).map(strip), url).toEqual([target]);
    expect(only('https://example.com/', ['https://framatube.org/videos/embed/kkGMgK9ZtnKfYAgnEtQxbv'])).toEqual([{
      provider: 'peertube', id: 'kkGMgK9ZtnKfYAgnEtQxbv', origin: 'https://framatube.org', frameUrl: 'https://framatube.org/videos/embed/kkGMgK9ZtnKfYAgnEtQxbv',
    }]);
  });

  it('leaves out the sites’ other pages', () => {
    const pages = [
      'https://www.twitch.tv/directory', 'https://www.twitch.tv/settings/profile', 'https://www.twitch.tv/riotgames/videos', 'https://www.twitch.tv/videos',
      'https://www.twitch.tv/riotgames/clip/AbcDef', 'https://clips.twitch.tv/AbcDef', 'https://www.twitch.tv/', 'https://player.twitch.tv/?parent=x',
      'https://kick.com/', 'https://kick.com/categories', 'https://kick.com/xqc/videos', 'https://kick.com/xqc/clips', 'https://kick.com/browse',
      'https://kick.com/xqc/videos/not-a-uuid',
      'https://odysee.com/', 'https://odysee.com/@BrodieRobertson:5', 'https://odysee.com/$/following', 'https://odysee.com/$/settings',
      'https://rumble.com/', 'https://rumble.com/videos', 'https://rumble.com/c/WMAR', 'https://rumble.com/videos?sort=views',
      'https://example.com/w/kkGMgK9ZtnKfYAgnEtQxbv', 'https://framatube.org/videos/watch/9c9de5e8-0a1e-484a-b099-e80766180a6d',
      'https://framatube.org/videos/embed/not-an-id',
      'https://bsky.app/profile/bsky.app', 'https://bsky.app/', 'https://www.pinterest.com/ideas/', 'https://www.pinterest.com/pin/create/',
      'https://imgur.com/upload', 'https://imgur.com/user/someone', 'https://imgur.com/', 'https://imgur.com/hot',
      'https://coub.com/', 'https://archive.org/', 'https://archive.org/search?query=x', 'https://www.ted.com/talks', 'https://www.bitchute.com/channel/bitchute/',
      'https://9gag.com/', 'https://example.com/videos/635475444', 'not a url', 'javascript:alert(1)',
    ];
    for (const page of pages) expect(only(page), page).toEqual([]);
  });

  it('reads the hints: a Rumble page’s player stands for the page, a PeerTube instance’s video', () => {
    const page = 'https://rumble.com/v5n2rlo-wmar-2-news-latest-headlines.html';
    const frameUrl = page;
    expect(targetsOf({ pageUrl: page, hints: [{ provider: 'rumble', id: 'v5ldrnu', page: true, frameUrl }] })).toEqual([
      { provider: 'rumble', id: 'v5ldrnu', embed: 'v5ldrnu', frameUrl },
    ]);
    const watch = 'https://framatube.org/w/kkGMgK9ZtnKfYAgnEtQxbv';
    expect(targetsOf({ pageUrl: watch, hints: [{ provider: 'peertube', id: 'kkGMgK9ZtnKfYAgnEtQxbv', origin: 'https://framatube.org', frameUrl: watch }] })).toEqual([
      { provider: 'peertube', id: 'kkGMgK9ZtnKfYAgnEtQxbv', origin: 'https://framatube.org', frameUrl: watch },
    ]);
    const broken = [
      { provider: 'rumble', id: 'not an id' }, { provider: 'peertube', id: 'kkGMgK9ZtnKfYAgnEtQxbv', origin: 'javascript:x' }, { provider: 'peertube', id: 'short', origin: 'https://a.b' },
      { provider: 'twitch', id: 'v1' }, null, 'text',
    ];
    expect(targetsOf({ pageUrl: 'https://example.com/', hints: broken })).toEqual([]);
  });

  it('keeps each target once and at most twenty', () => {
    const frames = Array.from({ length: 30 }, (unused, i) => `https://coub.com/embed/a${i}`);
    expect(targetsOf({ pageUrl: 'https://coub.com/view/a0', frameUrls: frames })).toHaveLength(20);
    expect(targetsOf({ pageUrl: 'https://coub.com/view/a0', frameUrls: ['https://coub.com/embed/a0'] })).toHaveLength(1);
    expect(targetsOf()).toEqual([]);
  });
});

// ------------------------------------------------------------------------------------------------- the page
describe('pageHints', () => {
  const run = (html, url) => JSON.parse(JSON.stringify(new JSDOM(html, { url, runScripts: 'outside-only' }).window.eval(`(${pageHints.toString()})()`)));

  it('finds a Rumble page’s player in its JSON-LD', () => {
    const html = '<script type="application/ld+json">[{"@type":"VideoObject","embedUrl":"https:\\/\\/rumble.com\\/embed\\/v5ldrnu\\/"}]</script>';
    expect(run(html, 'https://rumble.com/v5n2rlo-x.html')).toEqual([{ provider: 'rumble', id: 'v5ldrnu', page: true }]);
    expect(run(html, 'https://example.com/v5n2rlo-x.html')).toEqual([]);
  });

  it('finds a PeerTube instance’s video by its og:platform', () => {
    const html = '<meta property="og:platform" content="PeerTube">';
    expect(run(html, 'https://framatube.org/w/kkGMgK9ZtnKfYAgnEtQxbv?start=10')).toEqual([{ provider: 'peertube', id: 'kkGMgK9ZtnKfYAgnEtQxbv', origin: 'https://framatube.org' }]);
    expect(run(html, 'https://framatube.org/videos/watch/9c9de5e8-0a1e-484a-b099-e80766180a6d')).toEqual([
      { provider: 'peertube', id: '9c9de5e8-0a1e-484a-b099-e80766180a6d', origin: 'https://framatube.org' },
    ]);
    expect(run(html, 'https://framatube.org/c/channel/videos')).toEqual([]);
    expect(run('<meta property="og:platform" content="WordPress">', 'https://framatube.org/w/kkGMgK9ZtnKfYAgnEtQxbv')).toEqual([]);
  });
});

// ------------------------------------------------------------------------------------------------- Twitch
describe('Twitch', () => {
  const playlist = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nchunked.m3u8';

  it('reads a video’s HLS master through its access token', async () => {
    const { items, fetch } = await resolvePage('https://www.twitch.tv/videos/635475444', [
      [/^https:\/\/gql\.twitch\.tv\/gql$/, fixture('twitch-video.json')],
      [/^https:\/\/usher\.ttvnw\.net\/vod\/635475444\.m3u8\?/, playlist],
    ]);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ key: 'twitch:v635475444:hls', kind: 'video', format: 'hls', title: 'Riot Games', duration: 11643, provider: 'twitch' });
    expect(items[0].live).toBeUndefined();
    const usher = new URL(items[0].url);
    expect(usher.searchParams.get('sig')).toBe('c515d55f4e5efcb22976b2043a1c5d9604467737');
    expect(JSON.parse(usher.searchParams.get('token')).vod_id).toBe(635475444);
    const [query] = fetch.calls;
    expect(query.init).toMatchObject({ method: 'POST', headers: { 'Client-ID': 'ue6666qo983tsx6so1t0vnawi233wa' } });
    expect(JSON.parse(query.init.body).query).toContain('videoPlaybackAccessToken(id:"635475444"');
    expectSiteItems(items);
  });

  it('gives nothing for a video only subscribers may watch, or one that is gone', async () => {
    const refused = await resolvePage('https://www.twitch.tv/videos/635475444', [
      [/gql/, fixture('twitch-video.json')], [/usher/, () => answer('[{"error":"vod_manifest_restricted"}]', { status: 403 })],
    ]);
    expect(refused.items).toEqual([]);
    const gone = await resolvePage('https://www.twitch.tv/videos/635475444', [[/gql/, { data: { video: null, videoPlaybackAccessToken: null } }]]);
    expect(gone.items).toEqual([]);
  });

  it('marks a video still being recorded as live', async () => {
    const recording = fixture('twitch-video.json');
    recording.data.video.status = 'RECORDING';
    const { items } = await resolvePage('https://www.twitch.tv/videos/635475444', [[/gql/, recording], [/usher/, playlist]]);
    expect(items[0]).toMatchObject({ key: 'twitch:v635475444:hls', live: true });
  });

  it('reads a live channel, and nothing when it is offline', async () => {
    const { items, fetch } = await resolvePage('https://www.twitch.tv/riotgames', [[/gql/, fixture('twitch-live.json')]]);
    expect(items).toEqual([expect.objectContaining({
      key: 'twitch:live-riotgames:hls', format: 'hls', live: true, title: 'Worlds 2026 - Finals', thumbnail: 'https://static-cdn.jtvnw.net/previews-ttv/live_user_riotgames-1280x720.jpg',
    })]);
    expect(items[0].url).toMatch(/^https:\/\/usher\.ttvnw\.net\/api\/channel\/hls\/riotgames\.m3u8\?.*sig=32b92172713d5e718ca00d569f83310b0b80d370/);
    expect(JSON.parse(fetch.calls[0].init.body).query).toContain('streamPlaybackAccessToken(channelName:"riotgames"');
    expectSiteItems(items);
    const offline = fixture('twitch-live.json');
    offline.data.user.stream = null;
    expect((await resolvePage('https://www.twitch.tv/riotgames', [[/gql/, offline]])).items).toEqual([]);
  });
});

// ------------------------------------------------------------------------------------------------- Kick
describe('Kick', () => {
  it('reads a clip from the tab when it is on Kick', async () => {
    const pageUrl = 'https://kick.com/spreen/clips/clip_01J8RGZRKHXHXXKJEHGRM932A5';
    const pageFetch = vi.fn(async () => pageAnswer(fixture('kick-clip.json')));
    const { items, fetch } = await resolvePage(pageUrl, [], { pageFetch });
    expect(pageFetch).toHaveBeenCalledWith('https://kick.com/api/v2/clips/clip_01J8RGZRKHXHXXKJEHGRM932A5', expect.objectContaining({ frameUrl: pageUrl }));
    expect(fetch).not.toHaveBeenCalled();
    expect(items).toEqual([expect.objectContaining({ key: 'kick:clip_01J8RGZRKHXHXXKJEHGRM932A5:hls', format: 'hls', title: 'KLJASLDJKLJKASDLJKDAS', duration: 43 })]);
    expectSiteItems(items);
  });

  it('reads a past broadcast’s HLS master, and refuses an encrypted one', async () => {
    const pageUrl = 'https://kick.com/xqc/videos/01a22e69-2b30-77b4-bd96-cf08a2bb583a';
    const pageFetch = vi.fn(async () => pageAnswer('blocked', 403));
    const { items, fetch } = await resolvePage(pageUrl, [[/^https:\/\/web\.kick\.com\/api\/v1\/stream\/01a22e69-2b30-77b4-bd96-cf08a2bb583a\/playback$/, fixture('kick-playback.json')]], { pageFetch });
    expect(pageFetch).toHaveBeenCalledTimes(1);
    expect(fetch.calls[0].init).toMatchObject({ method: 'POST', credentials: 'include' });
    expect(JSON.parse(fetch.calls[0].init.body)).toEqual({ video_player: { player: {} }, video_session: {}, user_session: { non_personalised_ads: true } });
    expect(items).toEqual([expect.objectContaining({
      key: 'kick:01a22e69-2b30-77b4-bd96-cf08a2bb583a:hls', format: 'hls', duration: 38717,
      url: 'https://web.kick.com/api/v1/stream/manifest.m3u8?init=eyJhbGciOiJIUzI1NiJ9.e30.signature',
    })]);
    expect(items[0].live).toBeUndefined();
    expectSiteItems(items);
    const encrypted = fixture('kick-playback.json');
    encrypted.video_session.video_encryption_type = 'WIDEVINE';
    expect(await resolvePage(pageUrl, [[/playback/, encrypted]])).toMatchObject({ items: [], protected: true });
  });

  it('reads a live channel, and nothing when it is offline or the API refuses', async () => {
    const { items } = await resolvePage('https://kick.com/xqc', [[/^https:\/\/kick\.com\/api\/v2\/channels\/xqc$/, fixture('kick-channel.json')]]);
    expect(items).toEqual([expect.objectContaining({
      key: 'kick:live-xqc:hls', format: 'hls', live: true, title: 'LIVE DRAMA NEWS', thumbnail: 'https://images.kick.com/video_thumbnails/xqc/thumbnail.webp',
    })]);
    expectSiteItems(items);
    const offline = { ...fixture('kick-channel.json'), livestream: null };
    expect((await resolvePage('https://kick.com/xqc', [[/channels/, offline]])).items).toEqual([]);
    expect((await resolvePage('https://kick.com/xqc', [[/channels/, { message: 'Not found' }]])).items).toEqual([]);
  });
});

// ------------------------------------------------------------------------------------------------- Odysee
describe('Odysee', () => {
  const page = 'https://odysee.com/@BrodieRobertson:5/apple-is-tracking-everything-you-do-on:e';
  const routes = (head) => [
    [/proxy\?m=resolve$/, fixture('odysee-resolve.json')],
    [/proxy\?m=get$/, fixture('odysee-get.json')],
    [/^https:\/\/player\.odycdn\.com\//, head],
  ];

  it('reads a claim’s uploaded file', async () => {
    const { items, fetch } = await resolvePage(page, routes(''));
    expect(items).toEqual([expect.objectContaining({
      key: 'odysee:e6b46b4ae2bb25c67915dad71ac5d202e47dba25:1080p', kind: 'video', format: 'mp4', size: 79159050, width: 1920, height: 1080, duration: 745,
      url: 'https://player.odycdn.com/v6/streams/e6b46b4ae2bb25c67915dad71ac5d202e47dba25/baac0c.mp4', title: 'Apple Is Tracking EVERYTHING You Do On Big Sur',
      thumbnail: 'https://thumbnails.lbry.com/SAFaipfXN_0', headers: { Referer: 'https://odysee.com/' },
    })]);
    const [resolveCall, getCall, headCall] = fetch.calls;
    expect(JSON.parse(resolveCall.init.body)).toEqual({ method: 'resolve', params: { urls: 'lbry://@BrodieRobertson#5/apple-is-tracking-everything-you-do-on#e' } });
    expect(JSON.parse(getCall.init.body)).toEqual({ method: 'get', params: { uri: 'lbry://@BrodieRobertson#5/apple-is-tracking-everything-you-do-on#e' } });
    expect(headCall.init.method).toBe('HEAD');
    expectSiteItems(items);
  });

  it('reads the HLS master the player redirects to', async () => {
    const master = 'https://player.odycdn.com/v6/streams/e6b46b4ae2bb25c67915dad71ac5d202e47dba25/master.m3u8';
    const { items } = await resolvePage(page, routes(() => answer('', { url: master })));
    expect(items).toEqual([expect.objectContaining({ key: 'odysee:e6b46b4ae2bb25c67915dad71ac5d202e47dba25:hls', format: 'hls', url: master })]);
  });

  it('gives nothing for a claim that cannot be resolved', async () => {
    expect((await resolvePage(page, [[/resolve/, { result: { 'lbry://x': { error: { name: 'NOT_FOUND' } } } }]])).items).toEqual([]);
    expect((await resolvePage(page, [])).items).toEqual([]);
  });
});

// ------------------------------------------------------------------------------------------------- Rumble
describe('Rumble', () => {
  const embed = 'https://rumble.com/embed/v5ldrnu/';
  const player = /^https:\/\/rumble\.com\/embedJS\/u3\/\?request=video&ver=2&v=v5ldrnu$/;

  it('reads every MP4 / WebM quality of a player', async () => {
    const { items } = await resolvePage(embed, [[player, fixture('rumble-embed.json')]]);
    expect(keys(items)).toEqual(['rumble:v5ldrnu:720p', 'rumble:v5ldrnu:480p', 'rumble:v5ldrnu:360p']);
    expect(items[0]).toMatchObject({ format: 'mp4', size: 57283801, width: 1280, height: 720, duration: 234, title: 'WMAR 2 News Latest Headlines | October 20, 6pm' });
    expect(items[1].variants.map((variant) => variant.format)).toEqual(['mp4', 'webm']);
    expectSiteItems(items);
  });

  it('adds the sound and the captions, and leaves out the archives', async () => {
    const data = fixture('rumble-embed.json');
    data.ua.hls = { auto: { url: 'https://rumble.com/hls-vod/5mz1a/playlist.m3u8', meta: {} } };
    data.ua.tar = { 720: { url: 'https://hugh.cdn.rumble.cloud/video/x.tar', meta: {} } };
    data.ua.audio = { 128: { url: 'https://hugh.cdn.rumble.cloud/video/x.aac', meta: { bitrate: 128 } } };
    data.cc = { en: { path: 'https://rumble.com/cc/x.vtt', language: 'English' } };
    const { items } = await resolvePage(embed, [[player, data]]);
    expect(keys(items)).toEqual(['rumble:v5ldrnu:720p', 'rumble:v5ldrnu:480p', 'rumble:v5ldrnu:360p', 'rumble:v5ldrnu:audio', 'rumble:v5ldrnu:subtitle:en']);
    expect(items[3]).toMatchObject({ format: 'aac', bitrate: 128 });
    expect(items[4]).toMatchObject({ format: 'vtt', title: 'WMAR 2 News Latest Headlines | October 20, 6pm (English)' });
    expect(items.some((item) => /\.tar$/.test(item.url))).toBe(false);
    expectSiteItems(items);
  });

  it('finds a watch page’s player in the page, or in its hint without reading the page', async () => {
    const page = 'https://rumble.com/v5n2rlo-wmar-2-news-latest-headlines.html';
    const html = '<script type="application/ld+json">{"embedUrl":"https:\\/\\/rumble.com\\/embed\\/v5ldrnu\\/"}</script>';
    const read = await resolvePage(page, [[/\.html$/, html], [player, fixture('rumble-embed.json')]]);
    expect(read.items[0].key).toBe('rumble:v5ldrnu:720p');
    const hinted = await resolvePage(page, [[player, fixture('rumble-embed.json')]], { hints: [{ provider: 'rumble', id: 'v5ldrnu', page: true, frameUrl: page }] });
    expect(hinted.items).toHaveLength(3);
    expect(hinted.fetch.calls.map((call) => call.url)).toEqual(['https://rumble.com/embedJS/u3/?request=video&ver=2&v=v5ldrnu']);
  });

  it('reads a live stream as its HLS master, and nothing for a missing video', async () => {
    const live = { ...fixture('rumble-embed.json'), live: 2, ua: { hls: { auto: { url: 'https://rumble.com/live-hls/x/playlist.m3u8' } } } };
    expect((await resolvePage(embed, [[player, live]])).items).toEqual([expect.objectContaining({ key: 'rumble:v5ldrnu:hls', live: true, format: 'hls' })]);
    expect((await resolvePage(embed, [[player, 'false']])).items).toEqual([]);
  });
});

// ------------------------------------------------------------------------------------------------- PeerTube
describe('PeerTube', () => {
  const frame = 'https://framatube.org/videos/embed/kkGMgK9ZtnKfYAgnEtQxbv';
  const routes = [
    [/^https:\/\/framatube\.org\/api\/v1\/videos\/kkGMgK9ZtnKfYAgnEtQxbv\/captions$/, fixture('peertube-captions.json')],
    [/^https:\/\/framatube\.org\/api\/v1\/videos\/kkGMgK9ZtnKfYAgnEtQxbv$/, fixture('peertube-video.json')],
  ];

  it('reads every resolution and the captions of an embedded video', async () => {
    const { items } = await resolvePage('https://example.com/', routes, { frameUrls: [frame] });
    const id = '9c9de5e8-0a1e-484a-b099-e80766180a6d';
    expect(keys(items)).toEqual([`peertube:${id}:1080p`, `peertube:${id}:720p`, `peertube:${id}:480p`, `peertube:${id}:subtitle:en`, `peertube:${id}:subtitle:fr`]);
    expect(items[0]).toMatchObject({ format: 'mp4', size: 16815344, width: 1920, height: 1080, duration: 113, title: 'What is PeerTube?' });
    expect(items[0].thumbnail).toBe('https://framatube.org/lazy-static/thumbnails/294e3020-218a-4af6-b1e9-b755102a5c5a.jpg');
    expect(items[4]).toMatchObject({ format: 'vtt', title: 'What is PeerTube? (French)' });
    expectSiteItems(items);
  });

  it('joins picture-only files with the sound file, and reads a live video as its HLS master', async () => {
    const split = fixture('peertube-video.json');
    split.streamingPlaylists[0].files = [
      { ...split.streamingPlaylists[0].files[1], hasAudio: false },
      { resolution: { id: 0 }, size: 900, fileUrl: 'https://framatube.org/static/x-0-fragmented.mp4', hasAudio: true, hasVideo: false },
    ];
    const { items } = await resolvePage('https://example.com/', [[/captions$/, { data: [] }], [/videos\/kkGMgK9ZtnKfYAgnEtQxbv$/, split]], { frameUrls: [frame] });
    expect(items[0]).toMatchObject({ quality: '720p', audio: { url: 'https://framatube.org/static/x-0-fragmented.mp4', format: 'm4a', size: 900 } });
    expect(items[0].videoOnly).toBeUndefined();
    expect(items[1]).toMatchObject({ kind: 'audio', format: 'm4a' });
    const live = { ...fixture('peertube-video.json'), isLive: true };
    const streaming = await resolvePage('https://example.com/', [[/captions$/, { data: [] }], [/videos\/kkGMgK9ZtnKfYAgnEtQxbv$/, live]], { frameUrls: [frame] });
    expect(streaming.items).toEqual([expect.objectContaining({ format: 'hls', live: true, url: live.streamingPlaylists[0].playlistUrl })]);
  });

  it('gives nothing when the instance does not answer', async () => {
    expect((await resolvePage('https://example.com/', [], { frameUrls: [frame] })).items).toEqual([]);
  });
});

// ------------------------------------------------------------------------------------------------- Bluesky
describe('Bluesky', () => {
  const thread = /^https:\/\/public\.api\.bsky\.app\/xrpc\/app\.bsky\.feed\.getPostThread\?/;
  const plc = [/^https:\/\/plc\.directory\/did:plc:z72i7hdynmk6r22z27h6tvur$/, fixture('bluesky-plc.json')];
  const blob = (cid) => `https://puffball.us-east.host.bsky.network/xrpc/com.atproto.sync.getBlob?did=did%3Aplc%3Az72i7hdynmk6r22z27h6tvur&cid=${cid}`;

  it('reads a post’s uploaded video, its HLS master and its captions', async () => {
    const { items, fetch } = await resolvePage('https://bsky.app/profile/bsky.app/post/3l3vgf77uco2g', [[thread, fixture('bluesky-video.json')], plc]);
    expect(keys(items)).toEqual(['bluesky:3l3vgf77uco2g:1080p', 'bluesky:3l3vgf77uco2g:hls', 'bluesky:3l3vgf77uco2g:subtitle:en']);
    expect(items[0]).toMatchObject({ url: blob('bafkreih7qpo7ef7hhtm7ehi7paimlieddrn5argpq4eayz6teez2qbsr7m'), format: 'mp4', size: 6688967, width: 1920, height: 1080 });
    expect(items[0].title).toMatch(/^Bluesky now has video! Update your app to version 1\.91 or refresh on.*…$/);
    expect(items[0].title.length).toBeLessThanOrEqual(72);
    expect(items[1].url).toMatch(/^https:\/\/video\.bsky\.app\/watch\/.*\/playlist\.m3u8$/);
    expect(items[2]).toMatchObject({ format: 'vtt', url: blob('bafkreidmznutyb2nxfndhw7czz6vngeljt6rua7hiih7tj4prsthtsqb2a') });
    expect(new URL(fetch.calls[0].url).searchParams.get('uri')).toBe('at://bsky.app/app.bsky.feed.post/3l3vgf77uco2g');
    expect(fetch.calls.filter((call) => /plc\.directory/.test(call.url))).toHaveLength(1);
    expectSiteItems(items);
  });

  it('reads a post’s pictures, a gallery, and the media beside a quoted post', async () => {
    const images = await resolvePage('https://bsky.app/profile/bsky.app/post/3n2m24be4e223', [[thread, fixture('bluesky-images.json')]]);
    expect(images.items).toEqual([expect.objectContaining({ key: 'bluesky:3n2m24be4e223:image', kind: 'image', width: 2400, height: 2400 })]);
    const gallery = await resolvePage('https://bsky.app/profile/bsky.app/post/3mnslrkd6ok2g', [[thread, fixture('bluesky-gallery.json')]]);
    expect(keys(gallery.items)).toEqual(['bluesky:3mnslrkd6ok2g:image:1', 'bluesky:3mnslrkd6ok2g:image:2']);
    const mixed = await resolvePage('https://bsky.app/profile/bsky.app/post/3m6zx562tss2c', [[thread, fixture('bluesky-mixed.json')]]);
    expect(mixed.items).toEqual([expect.objectContaining({ key: 'bluesky:3m6zx562tss2c:image', width: 591, height: 550 })]);
    for (const result of [images, gallery, mixed]) expectSiteItems(result.items);
  });

  it('reads the video of the post a post quotes, under the quoted post', async () => {
    const { items } = await resolvePage('https://bsky.app/profile/someone.bsky.social/post/3l6oe5mtr2c2j', [[thread, fixture('bluesky-quote.json')], plc]);
    expect(keys(items)).toEqual(['bluesky:3l3vgf77uco2g:1080p', 'bluesky:3l3vgf77uco2g:hls', 'bluesky:3l3vgf77uco2g:subtitle:en']);
  });

  it('asks bsky.social for the files when the account’s server is unknown, and gives nothing for a missing post', async () => {
    const { items } = await resolvePage('https://bsky.app/profile/bsky.app/post/3l3vgf77uco2g', [[thread, fixture('bluesky-video.json')]]);
    expect(items[0].url).toMatch(/^https:\/\/bsky\.social\/xrpc\/com\.atproto\.sync\.getBlob\?/);
    expect((await resolvePage('https://bsky.app/profile/bsky.app/post/3l3vgf77uco2g', [[thread, () => answer({ error: 'NotFound' }, { status: 400 })]])).items).toEqual([]);
  });
});

// ------------------------------------------------------------------------------------------------- Pinterest
describe('Pinterest', () => {
  const page = 'https://www.pinterest.com/pin/664281013778109217/';
  const resource = /^https:\/\/www\.pinterest\.com\/resource\/PinResource\/get\/\?data=/;

  it('reads a pin’s video and its original picture', async () => {
    const { items, fetch } = await resolvePage(page, [[resource, fixture('pinterest-pin.json')]]);
    expect(keys(items)).toEqual(['pinterest:664281013778109217:1080p', 'pinterest:664281013778109217:image']);
    expect(items[0]).toMatchObject({ format: 'mp4', width: 1080, height: 1920, duration: 57.7, title: 'Origami' });
    expect(items[1]).toMatchObject({ kind: 'image', format: 'jpg', url: 'https://i.pinimg.com/originals/51/22/2f/51222f3f14989389747aacf6db955563.jpg' });
    expect(fetch.calls[0].init.headers).toEqual({ 'X-Pinterest-PWS-Handler': 'www/[username].js' });
    expect(JSON.parse(new URL(fetch.calls[0].url).searchParams.get('data'))).toEqual({ options: { field_set_key: 'unauth_react_main_pin', id: '664281013778109217' } });
    expectSiteItems(items);
  });

  it('reads a story pin’s pages, keeps the HLS master only when there is no file, and leaves other sites’ videos', async () => {
    const story = fixture('pinterest-pin.json');
    const data = story.resource_response.data;
    data.videos = null;
    data.story_pin_data = { pages: [
      { blocks: [{ video: { video_list: { V_HLSV3_MOBILE: { url: 'https://v1.pinimg.com/videos/a.m3u8' } } } }] },
      { blocks: [{ video: { video_list: { V_EXP7: { url: 'https://v1.pinimg.com/videos/b.mp4', width: 720, height: 1280 } } } }] },
    ] };
    const { items } = await resolvePage(page, [[resource, story]]);
    expect(keys(items)).toEqual(['pinterest:664281013778109217:hls', 'pinterest:664281013778109217-2:720p', 'pinterest:664281013778109217:image']);
    const external = fixture('pinterest-pin.json');
    Object.assign(external.resource_response.data, { domain: 'youtube.com', embed: { src: 'https://www.youtube.com/embed/x' } });
    expect((await resolvePage(page, [[resource, external]])).items).toEqual([]);
  });
});

// ------------------------------------------------------------------------------------------------- Imgur
describe('Imgur', () => {
  it('reads an animated picture as an MP4 and as itself', async () => {
    const { items, fetch } = await resolvePage('https://imgur.com/A61SaA1', [[/^https:\/\/api\.imgur\.com\/post\/v1\/media\/A61SaA1\?client_id=546c25a59c58ad7&include=media$/, fixture('imgur-media.json')]]);
    expect(items).toEqual([
      expect.objectContaining({ key: 'imgur:A61SaA1:390p', kind: 'video', format: 'mp4', url: 'https://i.imgur.com/A61SaA1.mp4', thumbnail: 'https://i.imgur.com/A61SaA1h.jpg' }),
      expect.objectContaining({ key: 'imgur:A61SaA1:image', kind: 'image', format: 'gif', size: 47551124, title: 'MRW gifv is up and running without any bugs' }),
    ]);
    expect(fetch).toHaveBeenCalledTimes(1);
    expectSiteItems(items);
  });

  it('reads every picture of an album, and a gallery post that is not an album', async () => {
    const album = await resolvePage('https://imgur.com/a/iX265HX', [[/albums\/iX265HX/, fixture('imgur-album.json')]]);
    expect(keys(album.items)).toEqual(['imgur:Aa2IZ5m:360p', 'imgur:Aa2IZ5m:image', 'imgur:TO52EIJ:360p', 'imgur:TO52EIJ:image']);
    expectSiteItems(album.items);
    const gallery = await resolvePage('https://imgur.com/gallery/A61SaA1', [[/media\/A61SaA1/, fixture('imgur-media.json')]]);
    expect(gallery.fetch.calls.map((call) => new URL(call.url).pathname)).toEqual(['/post/v1/albums/A61SaA1', '/post/v1/media/A61SaA1']);
    expect(gallery.items).toHaveLength(2);
    expect((await resolvePage('https://imgur.com/A61SaA1', [])).items).toEqual([]);
  });
});

// ------------------------------------------------------------------------------------------------- Coub
describe('Coub', () => {
  it('reads the shared video, the picture-only loops and the sound', async () => {
    const { items } = await resolvePage('https://coub.com/view/5u5n1', [[/^https:\/\/coub\.com\/api\/v2\/coubs\/5u5n1\.json$/, fixture('coub.json')]]);
    expect(keys(items)).toEqual(['coub:5u5n1:share', 'coub:5u5n1:536p', 'coub:5u5n1:268p', 'coub:5u5n1:audio']);
    expect(items[1]).toMatchObject({ videoOnly: true, width: 1280, height: 536, size: 1838688 });
    expect(items[1].audio).toBeUndefined();
    expect(items[3]).toMatchObject({ kind: 'audio', format: 'mp3', size: 4706637 });
    expect(items[0]).toMatchObject({ title: 'The Matrix Moonwalk', duration: 4.6 });
    expectSiteItems(items);
    expect((await resolvePage('https://coub.com/view/5u5n1', [])).items).toEqual([]);
  });
});

// ------------------------------------------------------------------------------------------------- Internet Archive
describe('Internet Archive', () => {
  const metadata = [/^https:\/\/archive\.org\/metadata\/Cops1922$/, fixture('archive.json')];

  it('reads every original media file and the ones made from it, without thumbnails or metadata', async () => {
    const { items } = await resolvePage('https://archive.org/details/Cops1922', [metadata]);
    expect(keys(items)).toEqual(['archive:Cops1922:Cops-v2.mp4', 'archive:Cops1922:Cops-v2.ogv']);
    expect(items[0]).toMatchObject({
      kind: 'video', format: 'mp4', url: 'https://archive.org/download/Cops1922/Cops-v2.mp4', size: 164088517, duration: 1091.96, quality: '480p',
      title: 'Buster Keaton\'s "Cops" (1922)', thumbnail: 'https://archive.org/services/img/Cops1922',
    });
    expect(items[1]).toMatchObject({ format: 'ogv', quality: '300p', width: 400, height: 300 });
    expectSiteItems(items);
  });

  it('reads only the file the address names, and the files of many', async () => {
    const one = await resolvePage('https://archive.org/details/Cops1922/Cops-v2.ogv', [metadata]);
    expect(keys(one.items)).toEqual(['archive:Cops1922:Cops-v2.ogv']);
    const many = { metadata: { identifier: 'tapes', title: 'Tapes' }, files: Array.from({ length: 250 }, (unused, i) => ({ name: `side ${i}/track #${i}.mp3`, source: 'original', format: 'VBR MP3', length: '1:02' })) };
    const { items } = await resolvePage('https://archive.org/details/tapes', [[/metadata\/tapes$/, many]]);
    expect(items).toHaveLength(200);
    expect(items[1]).toMatchObject({ kind: 'audio', format: 'mp3', url: 'https://archive.org/download/tapes/side%201/track%20%231.mp3', title: 'track #1', duration: 62, quality: 'VBR MP3' });
    expectSiteItems(items);
  });
});

// ------------------------------------------------------------------------------------------------- TED
describe('TED', () => {
  const page = 'https://www.ted.com/talks/candace_parker_how_to_break_down_barriers_and_not_accept_limits';

  it('reads a talk’s MP4 files and its HLS master', async () => {
    const { items } = await resolvePage(page, [[/^https:\/\/www\.ted\.com\/talks\//, fixtureText('ted-page.html')]]);
    const id = 'candace_parker_how_to_break_down_barriers_and_not_accept_limits';
    expect(keys(items)).toEqual([`ted:${id}:1200k`, `ted:${id}:hls`]);
    expect(items[0]).toMatchObject({ format: 'mp4', duration: 679, title: 'How to break down barriers and not accept limits', size: 101850000, estimated: true });
    expect(items[1].url).toBe('https://hls.ted.com/project_masters/7506/manifest.m3u8?intro_master_id=9294');
    expectSiteItems(items);
  });

  it('gives nothing for a talk that is only on YouTube', async () => {
    const external = fixtureText('ted-page.html').replace(/"hlsUrl":"[^"]*",/, '').replace(/"resources":\{.*\}\}\}\}\}\}/, '"resources":{}}}}}}');
    expect((await resolvePage(page, [[/ted\.com/, external]])).items).toEqual([]);
  });
});

// ------------------------------------------------------------------------------------------------- BitChute
describe('BitChute', () => {
  it('reads a video’s file and details', async () => {
    const { items, fetch } = await resolvePage('https://www.bitchute.com/video/UGlrF9o9b-Q/', [
      [/^https:\/\/api\.bitchute\.com\/api\/beta\/video\/media$/, fixture('bitchute-media.json')],
      [/^https:\/\/api\.bitchute\.com\/api\/beta\/video$/, fixture('bitchute-video.json')],
    ]);
    expect(items).toEqual([expect.objectContaining({ key: 'bitchute:UGlrF9o9b-Q:mp4', format: 'mp4', duration: 16, title: 'This is the first video on #BitChute !' })]);
    expect(fetch.calls.map((call) => JSON.parse(call.init.body))).toEqual([{ video_id: 'UGlrF9o9b-Q' }, { video_id: 'UGlrF9o9b-Q' }]);
    expectSiteItems(items);
    expect((await resolvePage('https://www.bitchute.com/video/UGlrF9o9b-Q/', [])).items).toEqual([]);
  });
});

// ------------------------------------------------------------------------------------------------- 9GAG
describe('9GAG', () => {
  const page = 'https://9gag.com/gag/ae5Ag7B';

  it('reads an animated post from the tab, every codec a variant', async () => {
    const pageFetch = vi.fn(async () => pageAnswer(fixture('ninegag.json')));
    const { items } = await resolvePage(page, [], { pageFetch });
    expect(items).toEqual([expect.objectContaining({
      key: 'ninegag:ae5Ag7B:281p', format: 'mp4', codec: 'h264', duration: 16, title: 'Capybara Agility Training & More', thumbnail: 'https://img-9gag-fun.9cache.com/photo/ae5Ag7B_700b.jpg',
    })]);
    expect(items[0].variants.map((variant) => variant.codec)).toEqual(['h264', 'h265', 'vp9', 'vp8']);
    expectSiteItems(items);
  });

  it('reads a photo post’s largest picture, and nothing when Cloudflare refuses', async () => {
    const photo = fixture('ninegag.json');
    photo.data.post.type = 'Photo';
    delete photo.data.post.images.image460sv;
    const { items } = await resolvePage(page, [], { pageFetch: async () => pageAnswer(photo) });
    expect(items).toEqual([expect.objectContaining({ key: 'ninegag:ae5Ag7B:image', kind: 'image', width: 700, url: 'https://img-9gag-fun.9cache.com/photo/ae5Ag7B_700b.jpg' })]);
    expect((await resolvePage(page, [[/9gag/, () => answer('', { status: 403 })]])).items).toEqual([]);
  });
});

// ------------------------------------------------------------------------------------------------- never throws
describe('resolveTarget', () => {
  it('never throws', async () => {
    const throwing = async () => { throw new Error('offline'); };
    expect(await resolveTarget(null, { fetch: throwing })).toEqual({ items: [] });
    expect(await resolveTarget({ provider: 'twitch', id: 'v1', video: '1' })).toEqual({ items: [] });
    expect(await resolveTarget({ provider: 'unknown', id: 'x' }, { fetch: throwing })).toEqual({ items: [] });
    expect(await resolveTarget({ provider: 'constructor', id: 'x' }, { fetch: throwing })).toEqual({ items: [] });
    for (const pageUrl of ['https://www.twitch.tv/videos/1', 'https://kick.com/xqc', 'https://odysee.com/@a:1/b:2', 'https://rumble.com/embed/v1/', 'https://bsky.app/profile/a.b/post/x',
      'https://www.pinterest.com/pin/1/', 'https://imgur.com/abcde', 'https://coub.com/view/x', 'https://archive.org/details/x', 'https://www.ted.com/talks/x',
      'https://www.bitchute.com/video/x/', 'https://9gag.com/gag/abcde']) {
      const [target] = targetsOf({ pageUrl });
      expect(await resolveTarget(target, { fetch: throwing, pageFetch: throwing, pageUrl }), pageUrl).toEqual({ items: [] });
      expect(await resolveTarget(target, { fetch: async () => answer('<html>not json'), pageUrl }), pageUrl).toEqual({ items: [] });
    }
  });
});
