import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { JSDOM } from 'jsdom';

vi.mock('../../utils/youtube.js', async (importOriginal) => ({ ...(await importOriginal()), findOnYoutubeMusic: vi.fn(), youtubePlayer: vi.fn() }));

const { pageHints, targetsOf, resolveTarget, resolveMatch, forgetSoundcloudClient } = await import('../../utils/music.js');
const youtube = await import('../../utils/youtube.js');

const fixtureText = (name) => readFileSync(resolve(process.cwd(), 'tests/fixtures/music', name), 'utf8');
const fixture = (name) => JSON.parse(fixtureText(name));
const escapeAttribute = (text) => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

const CLIENT = 'a'.repeat(32);
const OTHER_CLIENT = 'b'.repeat(32);

function answer(body, { status = 200, headers = {} } = {}) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  const lowered = Object.fromEntries(Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]));
  return { ok: status >= 200 && status < 300, status, json: async () => JSON.parse(text), text: async () => text, headers: { get: (name) => lowered[name.toLowerCase()] ?? null } };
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

const streamOf = (url) => ({ url: `https://playback.media-streaming.soundcloud.cloud/${url.split('/').slice(-3, -2)[0].slice(0, 8)}/playlist.m3u8` });
const soundcloudStreams = [/api-v2\.soundcloud\.com\/media\/.+\/stream\/hls/, (url) => answer(streamOf(url))];

beforeEach(() => forgetSoundcloudClient());

// ------------------------------------------------------------------------------------------------- targets
describe('targetsOf', () => {
  const only = (pageUrl, frameUrls = []) => targetsOf({ pageUrl, frameUrls });

  it('reads the pages and embeds of every site', () => {
    const cases = [
      ['https://soundcloud.com/the80m/the-following', 'soundcloud', 'the80m/the-following'],
      ['https://m.soundcloud.com/the-concept-band/sets/the-royal-concept-ep?si=1', 'soundcloud', 'the-concept-band/sets/the-royal-concept-ep'],
      ['https://soundcloud.com/the80m/tracks', 'soundcloud', 'the80m'],
      ['https://jstrecords.bandcamp.com/album/entropy-ep/', 'bandcamp', 'jstrecords.bandcamp.com/album/entropy-ep'],
      ['https://bandcamp.com/EmbeddedPlayer/album=4127177325/size=large/', 'bandcamp', 'album-4127177325'],
      ['https://open.spotify.com/intl-de/track/4cOdK2wGLETKBW3PvgPWqT?si=x', 'spotify', 'track:4cOdK2wGLETKBW3PvgPWqT'],
      ['https://open.spotify.com/embed/playlist/37i9dQZF1DXcBWIGoYBM5M', 'spotify', 'playlist:37i9dQZF1DXcBWIGoYBM5M'],
      ['https://embed.spotify.com/?uri=spotify:album:6N9PS4QXF1D0OWPk0Sxtb4', 'spotify', 'album:6N9PS4QXF1D0OWPk0Sxtb4'],
      ['https://www.deezer.com/en/track/3135556', 'deezer', 'track:3135556'],
      ['https://widget.deezer.com/widget/dark/playlist/908622995', 'deezer', 'playlist:908622995'],
      ['https://music.yandex.ru/album/540508/track/4878838', 'yandex-music', 'track:4878838'],
      ['https://music.yandex.com/album/540508', 'yandex-music', 'album:540508'],
      ['https://music.yandex.ru/users/music-blog/playlists/2271', 'yandex-music', 'playlist:music-blog:2271'],
      ['https://music.yandex.ru/iframe/#track/4878838/540508', 'yandex-music', 'track:4878838'],
      ['https://music.apple.com/us/album/discovery/697194953', 'apple-music', 'album:697194953'],
      ['https://music.apple.com/us/album/discovery/697194953?i=697195787', 'apple-music', 'album:697194953:697195787'],
      ['https://embed.music.apple.com/us/playlist/pl.f4d106fed2bd41149aaacabb233eb5eb', 'apple-music', 'playlist:pl.f4d106fed2bd41149aaacabb233eb5eb'],
      ['https://www.qobuz.com/us-en/album/discovery-daft-punk/0724384960650', 'qobuz', 'album:0724384960650'],
      ['https://open.qobuz.com/album/0724384960650', 'qobuz', 'album:0724384960650'],
    ];
    for (const [url, provider, id] of cases) expect(only(url).map((target) => [target.provider, target.id]), url).toEqual([[provider, id]]);
  });

  it('turns the addresses into what each resolver asks for', () => {
    expect(only('https://soundcloud.com/the80m/the-following?in=x')[0].api).toBe(`https://api-v2.soundcloud.com/resolve?url=${encodeURIComponent('https://soundcloud.com/the80m/the-following')}`);
    expect(only('https://music.yandex.ru/album/540508')[0].path).toBe('albums/540508/with-tracks');
    expect(only('https://music.apple.com/us/album/697194953?i=697195787')[0]).toMatchObject({ type: 'song-in-album', url: 'https://music.apple.com/us/album/-/697194953', trackId: '697195787' });
    expect(only('https://play.qobuz.com/album/0724384960650')[0].url).toBe('https://www.qobuz.com/us-en/album/-/0724384960650');
  });

  it('reads SoundCloud’s embedded players, secret tokens and users included', () => {
    const widget = (inner) => `https://w.soundcloud.com/player/?url=${encodeURIComponent(inner)}&auto_play=false`;
    const targets = targetsOf({ pageUrl: 'https://example.com/', frameUrls: [
      widget('https://api.soundcloud.com/tracks/62986583'),
      widget('https://api.soundcloud.com/playlists/2284613?secret_token=s-abc'),
      widget('https://api.soundcloud.com/users/312384765'),
    ] });
    expect(targets.map((target) => [target.id, target.api])).toEqual([
      ['tracks:62986583', 'https://api-v2.soundcloud.com/tracks/62986583'],
      ['playlists:2284613', 'https://api-v2.soundcloud.com/playlists/2284613?secret_token=s-abc'],
      ['users:312384765', 'https://api-v2.soundcloud.com/users/312384765/tracks?limit=100'],
    ]);
  });

  it('skips pages that are no one’s tracks and addresses of other sites', () => {
    for (const url of ['https://soundcloud.com/discover', 'https://soundcloud.com/the80m/likes', 'https://soundcloud.com/', 'https://open.spotify.com/show/4rOoJ6Egrf8K2IrywzwOMk',
      'https://bandcamp.com/discover', 'https://example.com/', 'not an address', 'ftp://soundcloud.com/the80m']) expect(only(url), url).toEqual([]);
  });

  it('gives SoundCloud’s targets the client the page uses', () => {
    const hints = [{ provider: 'soundcloud', clientId: CLIENT, scripts: ['https://a-v2.sndcdn.com/assets/1-a.js'], oauthToken: '2-123' }];
    expect(targetsOf({ pageUrl: 'https://soundcloud.com/the80m/the-following', hints })[0]).toMatchObject({ clientId: CLIENT, scripts: hints[0].scripts, oauthToken: '2-123' });
  });

  it('takes Bandcamp’s data from the page instead of its address', () => {
    const tralbum = fixture('bandcamp-tralbum.json');
    const pageUrl = 'https://jstrecords.bandcamp.com/album/entropy-ep';
    const targets = targetsOf({ pageUrl, hints: [{ provider: 'bandcamp', tralbum, album: '', frameUrl: pageUrl }] });
    expect(targets).toEqual([{ provider: 'bandcamp', id: 'album-4127177325', tralbum, album: '' }]);

    const embed = 'https://bandcamp.com/EmbeddedPlayer/track=1317106790/size=small/';
    const player = fixture('bandcamp-player.json');
    const embedded = targetsOf({ pageUrl: 'https://example.com/', frameUrls: [embed], hints: [{ provider: 'bandcamp', player, frameUrl: embed }] });
    expect(embedded).toEqual([{ provider: 'bandcamp', id: 'track-1317106790', player }]);
  });

  it('adds what a page says it plays, once, but not on sites listed by their own rows', () => {
    const playing = { provider: 'nowplaying', title: 'Around the World', artist: 'Daft Punk', album: 'Homework', artwork: 'https://example.com/cover.jpg', duration: 429 };
    const targets = targetsOf({ pageUrl: 'https://radio.example.com/', hints: [playing, { ...playing, frameUrl: 'https://player.example.com/' }] });
    expect(targets).toHaveLength(1);
    expect(targets[0]).toMatchObject({ provider: 'nowplaying', title: 'Around the World', artist: 'Daft Punk', album: 'Homework', duration: 429 });
    expect(targets[0].id).toMatch(/^[0-9a-z]+$/);
    expect(targetsOf({ pageUrl: 'https://www.youtube.com/watch?v=x', hints: [playing] })).toEqual([]);
    expect(targetsOf({ pageUrl: 'https://example.com/', hints: [{ ...playing, frameUrl: 'https://w.soundcloud.com/player/' }] })).toEqual([]);
  });

  it('keeps 20 targets at most, each once', () => {
    const frameUrls = Array.from({ length: 30 }, (_, i) => `https://www.deezer.com/track/${i % 25}`);
    expect(targetsOf({ pageUrl: 'https://example.com/', frameUrls })).toHaveLength(20);
    expect(targetsOf({ pageUrl: 'https://www.deezer.com/track/1', frameUrls: ['https://www.deezer.com/fr/track/1'] })).toHaveLength(1);
  });
});

// ------------------------------------------------------------------------------------------------- page hints
describe('pageHints', () => {
  function run(html, url, prepare = () => {}) {
    const dom = new JSDOM(html, { url, runScripts: 'outside-only' });
    prepare(dom.window);
    return dom.window.eval(`(${pageHints.toString()})()`);
  }

  it('reads SoundCloud’s client, its scripts and the user’s token', () => {
    const html = '<script src="https://a-v2.sndcdn.com/assets/0-abc.js"></script><script src="https://example.com/x.js"></script>';
    const hints = run(html, 'https://soundcloud.com/the80m', (window) => {
      window.eval(`window.__sc_hydration = [{ hydratable: 'anonymousId', data: 'x' }, { hydratable: 'apiClient', data: { id: '${CLIENT}', isExpiring: true } }]`);
      window.document.cookie = 'oauth_token=2-123-456';
    });
    expect(hints).toEqual([{ provider: 'soundcloud', clientId: CLIENT, scripts: ['https://a-v2.sndcdn.com/assets/0-abc.js'], oauthToken: '2-123-456' }]);
  });

  it('reads nothing of SoundCloud on other sites', () => {
    expect(run('', 'https://example.com/', (window) => window.eval('window.__sc_hydration = []'))).toEqual([]);
  });

  it('reads Bandcamp’s track lists, trimmed', () => {
    const tralbum = { ...fixture('bandcamp-tralbum.json'), secret: 'dropped' };
    const html = `<script data-tralbum="${escapeAttribute(JSON.stringify(tralbum))}" data-embed="${escapeAttribute(JSON.stringify({ album_title: 'Entropy EP' }))}"></script>`;
    const [hint] = run(html, 'https://jstrecords.bandcamp.com/track/entropy');
    expect(hint.provider).toBe('bandcamp');
    expect(hint.album).toBe('Entropy EP');
    expect(hint.tralbum).not.toHaveProperty('secret');
    expect(hint.tralbum.trackinfo[0]).toEqual({ id: 1317106790, track_id: 1317106790, title: 'Entropy', duration: 175.165, file: tralbum.trackinfo[0].file, track_num: 1 });

    const player = fixture('bandcamp-player.json');
    const [embedded] = run(`<script data-player-data="${escapeAttribute(JSON.stringify(player))}"></script>`, 'https://bandcamp.com/EmbeddedPlayer/album=4127177325/');
    expect(embedded.player).toMatchObject({ album_id: 4127177325, album_title: '"Entropy" EP', album_art_id: 2171072477 });
    expect(embedded.player.tracks[1]).toEqual({ id: 507884965, title: 'Entropy (RoughMath Remix)', artist: 'Big Brother 84 x Mind Disorder', duration: 330.601, tracknum: 1, file: player.tracks[1].file, art_id: 3704042762 });
  });

  it('reads what the page plays, only while it plays', () => {
    const session = (playbackState) => (window) => Object.defineProperty(window.navigator, 'mediaSession', { configurable: true, value: {
      playbackState,
      metadata: { title: 'Around the World', artist: 'Daft Punk', album: 'Homework', artwork: [{ src: 'https://example.com/96.jpg', sizes: '96x96' }, { src: 'https://example.com/512.jpg', sizes: '512x512' }, { src: 'data:image/png;base64,AA', sizes: '1024x1024' }] },
    } });
    expect(run('', 'https://radio.example.com/', session('playing'))).toEqual([{ provider: 'nowplaying', title: 'Around the World', artist: 'Daft Punk', album: 'Homework', artwork: 'https://example.com/512.jpg', duration: 0 }]);
    expect(run('', 'https://radio.example.com/', session('paused'))).toEqual([]);
  });
});

// ------------------------------------------------------------------------------------------------- SoundCloud
describe('SoundCloud', () => {
  const trackUrl = 'https://soundcloud.com/the80m/the-following';
  const targetOf = (pageUrl, hint = { clientId: CLIENT }) => targetsOf({ pageUrl, hints: [{ provider: 'soundcloud', ...hint }] })[0];

  it('lists a track’s streams, best first, without the broken one', async () => {
    const fetchImplementation = fakeFetch([[/\/resolve\?/, fixture('soundcloud-track.json')], soundcloudStreams, [/\/download\?/, () => answer('', { status: 401 })]]);
    const { items } = await resolveTarget(targetOf(trackUrl), { fetch: fetchImplementation });
    expect(items.map((item) => [item.key, item.quality, item.format, item.size])).toEqual([
      ['soundcloud:343609555:hls_aac_160k', 'AAC 160 kbps', 'hls', 7940000],
      ['soundcloud:343609555:hls_aac_96k', 'AAC 96 kbps', 'hls', 4764000],
    ]);
    expect(items[0]).toMatchObject({
      provider: 'soundcloud', kind: 'audio', title: '80M - The Following', duration: 397, estimated: true, bitrate: 160, codec: 'aac', sources: ['site'],
      url: expect.stringMatching(/^https:\/\/playback\.media-streaming\.soundcloud\.cloud\//),
      thumbnail: 'https://i1.sndcdn.com/artworks-000243916348-ktoo7d-t300x300.jpg',
      tags: { title: 'The Following', artist: '80M', date: '2017-09-26', cover: 'https://i1.sndcdn.com/artworks-000243916348-ktoo7d-t500x500.jpg' },
    });
    expect(fetchImplementation.calls.every((call) => new URL(call.url).searchParams.get('client_id') === CLIENT)).toBe(true);
    expect(fetchImplementation.calls.some((call) => call.url.includes('0271ba8f'))).toBe(false); // abr_sq
  });

  it('adds the original file for a signed-in user', async () => {
    const original = 'https://cf-media.sndcdn.com/abc.wav?Policy=x';
    const fetchImplementation = fakeFetch([
      [/\/resolve\?/, fixture('soundcloud-track.json')], soundcloudStreams,
      [/\/tracks\/343609555\/download\?/, { redirectUri: original }],
      [(url, init) => url === original && init.method === 'HEAD', () => answer('', { headers: { 'Content-Type': 'audio/wav', 'Content-Length': '52428800' } })],
    ]);
    const { items } = await resolveTarget(targetOf(trackUrl, { clientId: CLIENT, oauthToken: '2-123' }), { fetch: fetchImplementation });
    expect(items[0]).toMatchObject({ key: 'soundcloud:343609555:original', url: original, format: 'wav', size: 52428800, quality: 'Original', title: '80M - The Following' });
    expect(items).toHaveLength(3);
    const download = fetchImplementation.calls.find((call) => call.url.includes('/download?'));
    expect(download.init).toMatchObject({ credentials: 'include', headers: { Authorization: 'OAuth 2-123' } });
  });

  it('lists a set’s tracks, its previews left out and the ones it only names asked for', async () => {
    const fetchImplementation = fakeFetch([[/\/resolve\?/, fixture('soundcloud-set.json')], [/\/tracks\?/, fixture('soundcloud-tracks.json')], soundcloudStreams]);
    const { items } = await resolveTarget(targetOf('https://soundcloud.com/the-concept-band/sets/the-royal-concept-ep'), { fetch: fetchImplementation });
    expect(items.map((item) => [item.key, item.title, item.tags.album])).toEqual([
      ['soundcloud:47127625:hls_aac_160k', 'The Royal Concept - Gimme Twice', 'The Royal Concept EP'],
      ['soundcloud:47127631:hls_aac_160k', 'The Royal Concept - Knocked Up', 'The Royal Concept EP'],
    ]);
    const asked = new URL(fetchImplementation.calls.find((call) => /\/tracks\?/.test(call.url)).url);
    expect([asked.searchParams.get('ids'), asked.searchParams.get('playlistId')]).toEqual(['47127631', '2284613']);
  });

  it('lists a user’s tracks', async () => {
    const fetchImplementation = fakeFetch([
      [/\/resolve\?/, { kind: 'user', id: 312384765, username: '80M' }],
      [/\/users\/312384765\/tracks\?/, fixture('soundcloud-user-tracks.json')], soundcloudStreams,
    ]);
    const { items } = await resolveTarget(targetOf('https://soundcloud.com/the80m'), { fetch: fetchImplementation });
    expect(items.map((item) => item.key)).toEqual(['soundcloud:2351501522:hls_aac_160k', 'soundcloud:2228552339:hls_aac_160k']);
    expect(new URL(fetchImplementation.calls[1].url).searchParams.get('limit')).toBe('100');
  });

  it('finds the client in SoundCloud’s scripts, and again when it is refused', async () => {
    let scriptsRead = 0;
    const fetchImplementation = fakeFetch([
      [/sndcdn\.com\/assets\/2-b\.js/, () => answer(`n={client_id:"${++scriptsRead === 1 ? CLIENT : OTHER_CLIENT}",env:"production"}`)],
      [/\/resolve\?/, (url) => (url.includes(OTHER_CLIENT) ? answer(fixture('soundcloud-track.json')) : answer('', { status: 401 }))],
      soundcloudStreams,
    ]);
    const target = targetOf(trackUrl, { scripts: ['https://a-v2.sndcdn.com/assets/1-a.js', 'https://a-v2.sndcdn.com/assets/2-b.js'] });
    const { items } = await resolveTarget(target, { fetch: fetchImplementation });
    expect(items).toHaveLength(2);
    expect(fetchImplementation.calls.filter((call) => call.url.includes('1-a.js'))).toEqual([]);
    // (the id is kept)
    const again = fakeFetch([[/\/resolve\?/, fixture('soundcloud-track.json')], soundcloudStreams]);
    await resolveTarget(targetOf(trackUrl, {}), { fetch: again });
    expect(new URL(again.calls[0].url).searchParams.get('client_id')).toBe(OTHER_CLIENT);
  });

  it('says a track is protected when its only streams are encrypted', async () => {
    const track = { ...fixture('soundcloud-track.json'), downloadable: false };
    track.media = { transcodings: [{ url: 'https://api-v2.soundcloud.com/media/x/stream/hls', preset: 'aac_160k', format: { protocol: 'ctr-encrypted-hls', mime_type: 'audio/mp4' } }] };
    const fetchImplementation = fakeFetch([[/\/resolve\?/, track]]);
    expect(await resolveTarget(targetOf(trackUrl), { fetch: fetchImplementation })).toEqual({ items: [], protected: true });
  });

  it('leaves out the 30 seconds SoundCloud plays to those who may not hear more', async () => {
    const fetchImplementation = fakeFetch([[/\/resolve\?/, fixture('soundcloud-track.json')], [/\/stream\/hls/, { url: 'https://cf-hls-media.sndcdn.com/playlist/0/30/abc.m3u8' }]]);
    expect(await resolveTarget(targetOf(trackUrl), { fetch: fetchImplementation })).toEqual({ items: [] });
  });
});

// ------------------------------------------------------------------------------------------------- Bandcamp
describe('Bandcamp', () => {
  const albumUrl = 'https://jstrecords.bandcamp.com/album/entropy-ep';
  const tralbum = fixture('bandcamp-tralbum.json');
  const failing = vi.fn(async () => { throw new Error('offline'); });

  it('lists an album’s tracks from the page’s data', async () => {
    const [target] = targetsOf({ pageUrl: albumUrl, hints: [{ provider: 'bandcamp', tralbum, album: '' }] });
    const { items } = await resolveTarget(target, { fetch: failing });
    expect(items).toHaveLength(3);
    expect(items[0]).toEqual({
      key: 'bandcamp:1317106790:mp3-128', provider: 'bandcamp', kind: 'audio', url: tralbum.trackinfo[0].file['mp3-128'], format: 'mp3',
      title: 'Big Brother 84 x Mind Disorder - Entropy', thumbnail: 'https://f4.bcbits.com/img/a2171072477_7.jpg', duration: 175, size: 2800000, estimated: true,
      bitrate: 128, quality: 'MP3 128 kbps', codec: 'mp3', sources: ['site'],
      tags: { title: 'Entropy', artist: 'Big Brother 84 x Mind Disorder', album: '"Entropy" EP', date: '2016-07-18', cover: 'https://f4.bcbits.com/img/a2171072477_10.jpg' },
    });
  });

  it('reads the page itself without the page’s data, from inside the tab first', async () => {
    const html = `<html><div id="x" data-embed="${escapeAttribute('{"album_title":"x"}')}"></div><script data-tralbum="${escapeAttribute(JSON.stringify(tralbum))}"></script></html>`;
    const [target] = targetsOf({ pageUrl: albumUrl });
    const pageFetch = vi.fn(async () => ({ ok: true, status: 200, text: html }));
    expect((await resolveTarget(target, { fetch: failing, pageFetch })).items.map((item) => item.key)).toEqual(['bandcamp:1317106790:mp3-128', 'bandcamp:507884965:mp3-128', 'bandcamp:2350421365:mp3-128']);
    expect(pageFetch).toHaveBeenCalledWith(albumUrl, {});

    const fetchImplementation = fakeFetch([[/bandcamp\.com\/album/, html]]);
    const refused = vi.fn(async () => ({ ok: false, status: 403, text: '' }));
    expect((await resolveTarget(target, { fetch: fetchImplementation, pageFetch: refused })).items).toHaveLength(3);
    expect(fetchImplementation.calls[0].init.credentials).toBe('include');
  });

  it('lists the embedded player’s tracks with their own pictures', async () => {
    const embed = 'https://bandcamp.com/EmbeddedPlayer/album=4127177325/size=large/';
    const [target] = targetsOf({ pageUrl: 'https://example.com/', frameUrls: [embed], hints: [{ provider: 'bandcamp', player: fixture('bandcamp-player.json'), frameUrl: embed }] });
    const { items } = await resolveTarget(target, { fetch: failing });
    expect(items.map((item) => [item.title, item.thumbnail, item.tags.album, item.tags.date])).toEqual([
      ['Big Brother 84 x Mind Disorder - Entropy', 'https://f4.bcbits.com/img/a1909796671_7.jpg', '"Entropy" EP', '2016-07-11'],
      ['Big Brother 84 x Mind Disorder - Entropy (RoughMath Remix)', 'https://f4.bcbits.com/img/a3704042762_7.jpg', '"Entropy" EP', '2016-07-11'],
      ['Big Brother 84 x Mind Disorder - Entropy (Aaronic Remix)', 'https://f4.bcbits.com/img/a3068143570_7.jpg', '"Entropy" EP', '2016-07-11'],
    ]);
  });
});

// ------------------------------------------------------------------------------------------------- matched services
const resolveUrl = (pageUrl, fetchImplementation, context = {}) => resolveTarget(targetsOf({ pageUrl })[0], { fetch: fetchImplementation, ...context });

describe('Spotify', () => {
  const embedPage = (name) => `<html><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { state: { data: { entity: fixture(name) } } } } })}</script></html>`;

  it('reads a track from its embed page', async () => {
    const fetchImplementation = fakeFetch([[/open\.spotify\.com\/embed\/track\/4cOdK2wGLETKBW3PvgPWqT$/, embedPage('spotify-track.json')]]);
    const { items } = await resolveUrl('https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT', fetchImplementation);
    expect(items).toEqual([{
      key: 'match:spotify:4cOdK2wGLETKBW3PvgPWqT', provider: 'spotify', kind: 'audio', format: 'm4a', title: 'Rick Astley - Never Gonna Give You Up',
      thumbnail: expect.stringMatching(/ab67616d0000b273baf89eb11ec7c657805d2da0$/), duration: 214, size: 3477500, estimated: true, quality: 'AAC', codec: 'aac',
      tags: { title: 'Never Gonna Give You Up', artist: 'Rick Astley', date: '1987-11-12', cover: expect.stringMatching(/ab67616d0000b273/) },
      match: { title: 'Never Gonna Give You Up', artists: ['Rick Astley'], album: '', duration: 214 }, sources: ['site'],
    }]);
    expect(items[0]).not.toHaveProperty('url');
  });

  it('reads an album’s tracks with the album, a playlist’s and an artist’s without', async () => {
    const album = (await resolveUrl('https://open.spotify.com/album/6N9PS4QXF1D0OWPk0Sxtb4', fakeFetch([[/embed\/album\//, embedPage('spotify-album.json')]]))).items;
    expect(album.map((item) => [item.key, item.match.album, !!item.tags.cover])).toEqual([
      ['match:spotify:4uLU6hMCjMI75M1A2tKUQC', 'Whenever You Need Somebody', true],
      ['match:spotify:6aiKIFjPwa3UvDCD5ecoJj', 'Whenever You Need Somebody', true],
      ['match:spotify:76QJgXPE3oc1cnkE4PFHEn', 'Whenever You Need Somebody', true],
    ]);
    const playlist = (await resolveUrl('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M', fakeFetch([[/embed\/playlist\//, embedPage('spotify-playlist.json')]]))).items;
    expect(playlist[1].match).toEqual({ title: 'BbY WOW', artists: ['KAROL G', 'Judeline', 'rusowsky'], album: '', duration: 226 });
    expect(playlist[1]).not.toHaveProperty('thumbnail');
    const artist = (await resolveUrl('https://open.spotify.com/artist/0gxyHStUsqpMadRV0Di1Qt', fakeFetch([[/embed\/artist\//, embedPage('spotify-artist.json')]]))).items;
    expect(artist.map((item) => item.title)).toEqual(['Rick Astley - Never Gonna Give You Up - 2022 Remaster', 'Rick Astley - Together Forever - 2022 Remaster', 'Rick Astley - Cry for Help - 2024 Remaster']);
  });
});

describe('Deezer', () => {
  it('reads a track, an album and a playlist from its API', async () => {
    const fetchImplementation = fakeFetch([
      [/api\.deezer\.com\/track\/3135556$/, fixture('deezer-track.json')],
      [/api\.deezer\.com\/album\/302127$/, fixture('deezer-album.json')],
      [/api\.deezer\.com\/playlist\/908622995$/, fixture('deezer-playlist.json')],
    ]);
    const [track] = (await resolveUrl('https://www.deezer.com/en/track/3135556', fetchImplementation)).items;
    expect(track).toMatchObject({
      key: 'match:deezer:3135556', title: 'Daft Punk - Harder, Better, Faster, Stronger', duration: 226,
      match: { title: 'Harder, Better, Faster, Stronger', artists: ['Daft Punk'], album: 'Discovery', duration: 226 },
      tags: { album: 'Discovery', date: '2001-03-12', cover: expect.stringMatching(/1000x1000/) },
    });
    const album = (await resolveUrl('https://www.deezer.com/album/302127', fetchImplementation)).items;
    expect(album.map((item) => [item.title, item.tags.album, item.tags.date])).toEqual([
      ['Daft Punk - One More Time', 'Discovery', '2001-03-07'], ['Daft Punk - Aerodynamic', 'Discovery', '2001-03-07'], ['Daft Punk - Digital Love', 'Discovery', '2001-03-07'],
    ]);
    const playlist = (await resolveUrl('https://www.deezer.com/playlist/908622995', fetchImplementation)).items;
    expect(playlist.map((item) => [item.title, item.match.album])).toEqual([
      ['The Beatles - Hey Jude', '1 (Remastered 2015)'], ['Louis Armstrong - What a Wonderful World', 'Georgia on My Mind (Remastered)'], ['The Moody Blues - Nights In White Satin', 'Nights In White Satin'],
    ]);
    expect(fetchImplementation.calls.every((call) => call.init.credentials === 'omit')).toBe(true);
  });

  it('lists nothing for what it doesn’t know', async () => {
    expect(await resolveUrl('https://www.deezer.com/track/1', fakeFetch([[/api\.deezer\.com/, fixture('deezer-missing.json')]]))).toEqual({ items: [] });
  });
});

describe('Yandex Music', () => {
  const track = (id, title, extra = {}) => ({
    id, title, durationMs: 200400, artists: [{ name: 'Zemfira' }, { name: 'Guest' }],
    albums: [{ id: 540508, title: 'Vendetta', year: 2005, releaseDate: '2005-03-01T00:00:00+03:00', coverUri: 'avatars.yandex.net/get-music-content/49876/abc/%%' }], ...extra,
  });

  it('reads a track, an album and a playlist from its API', async () => {
    const fetchImplementation = fakeFetch([
      [/\/tracks\/4878838$/, { result: [track('4878838', 'Dzhim', { version: 'Live' })] }],
      [/\/albums\/540508\/with-tracks$/, { result: { id: 540508, volumes: [[track('1', 'One')], [track('2', 'Two')]] } }],
      [/\/users\/music-blog\/playlists\/2271$/, { result: { tracks: [{ track: track('3', 'Three') }, { id: 4 }] } }],
    ]);
    const [single] = (await resolveUrl('https://music.yandex.ru/album/540508/track/4878838', fetchImplementation)).items;
    expect(single).toMatchObject({
      key: 'match:yandex-music:4878838', title: 'Zemfira, Guest - Dzhim (Live)', duration: 200, thumbnail: 'https://avatars.yandex.net/get-music-content/49876/abc/400x400',
      match: { title: 'Dzhim (Live)', artists: ['Zemfira', 'Guest'], album: 'Vendetta', duration: 200 }, tags: { date: '2005-03-01' },
    });
    expect((await resolveUrl('https://music.yandex.ru/album/540508', fetchImplementation)).items.map((item) => item.key)).toEqual(['match:yandex-music:1', 'match:yandex-music:2']);
    expect((await resolveUrl('https://music.yandex.ru/users/music-blog/playlists/2271', fetchImplementation)).items.map((item) => item.key)).toEqual(['match:yandex-music:3']);
  });

  it('asks from the page where the API refuses the background (451)', async () => {
    const fetchImplementation = fakeFetch([[/api\.music\.yandex\.net/, () => answer('', { status: 451 })]]);
    const pageFetch = vi.fn(async () => ({ ok: true, status: 200, text: JSON.stringify({ result: [track('4878838', 'Dzhim')] }) }));
    const { items } = await resolveUrl('https://music.yandex.ru/track/4878838', fetchImplementation, { pageFetch });
    expect(items.map((item) => item.title)).toEqual(['Zemfira, Guest - Dzhim']);
    expect(pageFetch).toHaveBeenCalledWith('https://api.music.yandex.net/tracks/4878838', {});
  });
});

describe('Apple Music', () => {
  const page = (name) => {
    const { serverData, linkedData } = fixture(name);
    return `<html><script type="application/ld+json">${JSON.stringify(linkedData)}</script>${serverData ? `<script type="application/json" id="serialized-server-data">${JSON.stringify(serverData)}</script>` : ''}</html>`;
  };
  const cover = (text) => expect.stringMatching(new RegExp(`${text}/600x600bb\\.jpg$`));

  it('reads an album’s tracks, or the one its address picks', async () => {
    const fetchImplementation = fakeFetch([[/music\.apple\.com\/us\/album\/discovery\/697194953$/, page('apple-music-album.json')], [/album\/-\/697194953$/, page('apple-music-album.json')]]);
    const { items } = await resolveUrl('https://music.apple.com/us/album/discovery/697194953', fetchImplementation);
    expect(items.map((item) => [item.key, item.title, item.duration])).toEqual([
      ['match:apple-music:697195462', 'Daft Punk - One More Time', 320], ['match:apple-music:697195570', 'Daft Punk - Aerodynamic', 213], ['match:apple-music:697195633', 'Daft Punk - Digital Love', 301],
    ]);
    expect(items[0].tags).toEqual({ title: 'One More Time', artist: 'Daft Punk', album: 'Discovery', date: '2001-03-12', cover: cover('dj.qrikkdwj.jpg') });
    expect((await resolveUrl('https://music.apple.com/us/album/697194953?i=697195570', fetchImplementation)).items.map((item) => item.key)).toEqual(['match:apple-music:697195570']);
  });

  it('reads a playlist’s tracks with each one’s album', async () => {
    const fetchImplementation = fakeFetch([[/playlist\/todays-hits\//, page('apple-music-playlist.json')]]);
    const { items } = await resolveUrl('https://music.apple.com/us/playlist/todays-hits/pl.f4d106fed2bd41149aaacabb233eb5eb', fetchImplementation);
    expect(items[1]).toMatchObject({ title: 'Olivia Rodrigo - stupid song', match: { album: 'you seem pretty sad for a girl so in love', duration: 210 }, tags: { cover: cover('26UMGIM39303.rgb.jpg') } });
    expect(items[1].tags).not.toHaveProperty('date');
  });

  it('reads a song from its page’s linked data', async () => {
    const fetchImplementation = fakeFetch([[/\/song\//, page('apple-music-song.json')]]);
    const { items } = await resolveUrl('https://music.apple.com/us/song/harder-better-faster-stronger/697195787', fetchImplementation);
    expect(items).toEqual([expect.objectContaining({
      key: 'match:apple-music:697195787', title: 'Daft Punk - Harder Better Faster Stronger', duration: 224,
      tags: { title: 'Harder Better Faster Stronger', artist: 'Daft Punk', album: 'Discovery', date: '2001-02-26', cover: cover('dj.qrikkdwj.jpg') },
    })]);
  });
});

describe('Qobuz', () => {
  it('reads an album’s tracks from its store page', async () => {
    const fetchImplementation = fakeFetch([[/qobuz\.com\/us-en\/album\//, fixtureText('qobuz-album.html')]]);
    const { items } = await resolveUrl('https://www.qobuz.com/us-en/album/discovery-daft-punk/0724384960650', fetchImplementation);
    expect(items.map((item) => [item.key, item.title, item.duration])).toEqual([['match:qobuz:1068442', 'Daft Punk - One More Time', 320], ['match:qobuz:1068443', 'Daft Punk - Aerodynamic', 212]]);
    expect(items[0].tags).toEqual({ title: 'One More Time', artist: 'Daft Punk', album: 'Discovery', date: '2001-03-07', cover: 'https://static.qobuz.com/images/covers/50/06/0724384960650_600.jpg' });
  });
});

describe('what a page plays', () => {
  it('is one track to find', async () => {
    const [target] = targetsOf({ pageUrl: 'https://radio.example.com/', hints: [{ provider: 'nowplaying', title: 'Around the World', artist: 'Daft Punk', album: '', artwork: 'https://example.com/cover.jpg', duration: 429 }] });
    const { items } = await resolveTarget(target, { fetch: vi.fn() });
    expect(items).toEqual([expect.objectContaining({
      key: `match:nowplaying:${target.id}`, title: 'Daft Punk - Around the World', thumbnail: 'https://example.com/cover.jpg', duration: 429,
      match: { title: 'Around the World', artists: ['Daft Punk'], album: '', duration: 429 },
    })]);
  });
});

describe('resolveTarget', () => {
  it('never throws', async () => {
    const failing = vi.fn(async () => { throw new Error('offline'); });
    for (const url of ['https://soundcloud.com/the80m/the-following', 'https://jstrecords.bandcamp.com/album/entropy-ep', 'https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT',
      'https://www.deezer.com/track/3135556', 'https://music.yandex.ru/track/1', 'https://music.apple.com/us/album/x/1', 'https://www.qobuz.com/us-en/album/x/1']) {
      expect(await resolveUrl(url, failing), url).toEqual({ items: [] });
    }
    expect(await resolveTarget({ provider: 'toString', id: '1' }, {})).toEqual({ items: [] });
    expect(await resolveTarget(null, {})).toEqual({ items: [] });
  });
});

// ------------------------------------------------------------------------------------------------- resolveMatch
describe('resolveMatch', () => {
  const match = { title: 'Harder, Better, Faster, Stronger', artists: ['Daft Punk'], album: 'Discovery', duration: 226 };
  const audio = (itag, mimeType, contentLength, averageBitrate) => ({ itag, mimeType, url: `https://rr1---sn-x.googlevideo.com/videoplayback?itag=${itag}`, contentLength: String(contentLength), averageBitrate, approxDurationMs: '226000' });
  const player = (formats) => ({
    playabilityStatus: { status: 'OK' },
    videoDetails: { videoId: 'gAjR4_CbPpQ', lengthSeconds: '226', title: 'Harder, Better, Faster, Stronger', author: 'Daft Punk - Topic',
      thumbnail: { thumbnails: [{ url: 'https://i.ytimg.com/vi/gAjR4_CbPpQ/default.jpg', width: 120, height: 90 }, { url: 'https://lh3.googleusercontent.com/cover=w544-h544', width: 544, height: 544 }] } },
    streamingData: { adaptiveFormats: formats },
  });
  const formats = [audio(140, 'audio/mp4; codecs="mp4a.40.2"', 3658000, 129000), audio(139, 'audio/mp4; codecs="mp4a.40.5"', 1300000, 48000), audio(251, 'audio/webm; codecs="opus"', 3400000, 121000)];

  it('finds the song on YouTube Music and gives the sound of the container wanted', async () => {
    const fetchImplementation = vi.fn();
    youtube.findOnYoutubeMusic.mockResolvedValue('gAjR4_CbPpQ');
    youtube.youtubePlayer.mockResolvedValue(player(formats));
    expect(await resolveMatch(match, { fetch: fetchImplementation })).toEqual({
      url: formats[0].url, format: 'm4a', size: 3658000, title: 'Daft Punk - Harder, Better, Faster, Stronger', videoId: 'gAjR4_CbPpQ', tags: { cover: 'https://lh3.googleusercontent.com/cover=w544-h544' },
    });
    expect(youtube.findOnYoutubeMusic).toHaveBeenCalledWith(match, { fetch: fetchImplementation });
    expect(youtube.youtubePlayer).toHaveBeenCalledWith('gAjR4_CbPpQ', { fetch: fetchImplementation, music: true });
    expect(await resolveMatch(match, { fetch: fetchImplementation, format: 'webm' })).toMatchObject({ url: formats[2].url, format: 'weba', size: 3400000 });
  });

  it('gives the other container when the video has no sound in the one wanted', async () => {
    youtube.findOnYoutubeMusic.mockResolvedValue('gAjR4_CbPpQ');
    youtube.youtubePlayer.mockResolvedValue(player([formats[2]]));
    expect(await resolveMatch(match, { fetch: vi.fn() })).toMatchObject({ url: formats[2].url, format: 'weba' });
  });

  it('gives null when the song isn’t found or can’t be played', async () => {
    youtube.findOnYoutubeMusic.mockResolvedValue('');
    expect(await resolveMatch(match, { fetch: vi.fn() })).toBeNull();
    youtube.findOnYoutubeMusic.mockResolvedValue('gAjR4_CbPpQ');
    youtube.youtubePlayer.mockResolvedValue({ ...player(formats), playabilityStatus: { status: 'LOGIN_REQUIRED' } });
    expect(await resolveMatch(match, { fetch: vi.fn() })).toBeNull();
    youtube.youtubePlayer.mockRejectedValue(new Error('HTTP 429'));
    expect(await resolveMatch(match, { fetch: vi.fn() })).toBeNull();
  });
});
