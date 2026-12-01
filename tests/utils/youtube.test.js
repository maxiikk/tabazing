import { describe, it, expect, beforeEach, vi } from 'vitest';
import { youtubeVideoId, youtubePlayer, youtubeMedia, matchTrack, musicSearchResults, findOnYoutubeMusic, youtubePlaylist, forgetVisitor } from '../../utils/youtube.js';

const ID = 'abcdefghijk';
const video = (itag, height, mime, size, fields = {}) => ({ itag, height, width: Math.round(height * 16 / 9), qualityLabel: `${height}p`, mimeType: mime, contentLength: String(size), bitrate: size / 100, url: `https://rr1.googlevideo.com/videoplayback?itag=${itag}`, ...fields });
const sound = (itag, mime, size, fields = {}) => ({ itag, mimeType: mime, contentLength: String(size), averageBitrate: size / 10, url: `https://rr1.googlevideo.com/videoplayback?itag=${itag}`, ...fields });
const MP4 = 'video/mp4; codecs="avc1.640028"', WEBM = 'video/webm; codecs="vp9"', AV1 = 'video/mp4; codecs="av01.0.08M.08"';
const M4A = 'audio/mp4; codecs="mp4a.40.2"', OPUS = 'audio/webm; codecs="opus"';
const player = (adaptiveFormats, fields = {}) => ({
  playabilityStatus: { status: 'OK' },
  videoDetails: { videoId: ID, title: 'Cats', author: 'Cat channel', lengthSeconds: '120', thumbnail: { thumbnails: [{ url: 'https://i.ytimg.com/vi/x/default.jpg', width: 120 }, { url: 'https://i.ytimg.com/vi/x/mq.jpg', width: 320 }] } },
  streamingData: { adaptiveFormats, formats: [video(18, 360, 'video/mp4; codecs="avc1.42001E, mp4a.40.2"', 5e6)] },
  ...fields,
});
const json = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) });

beforeEach(() => forgetVisitor());

describe('youtubeVideoId', () => {
  it('reads every kind of address, and nothing else', () => {
    for (const url of [`https://www.youtube.com/watch?v=${ID}&t=3`, `https://youtu.be/${ID}`, `https://m.youtube.com/shorts/${ID}`, `https://www.youtube-nocookie.com/embed/${ID}`, `https://music.youtube.com/watch?v=${ID}`, `https://www.youtube.com/live/${ID}`]) {
      expect(youtubeVideoId(url)).toBe(ID);
    }
    for (const url of ['https://www.youtube.com/', 'https://vimeo.com/watch?v=' + ID, 'https://www.youtube.com/watch?v=short', 'not a url']) expect(youtubeVideoId(url)).toBe('');
  });
});

describe('youtubeMedia', () => {
  it('a row for every quality, not just the one the page plays: each joined with the sound of its container', () => {
    const rows = youtubeMedia(player([
      video(137, 1080, MP4, 80e6), video(248, 1080, WEBM, 60e6), video(399, 1080, AV1, 50e6), video(136, 720, MP4, 40e6), video(160, 144, MP4, 2e6),
      sound(140, M4A, 2e6), sound(251, OPUS, 1.8e6),
    ]));
    const videos = rows.filter((row) => row.kind === 'video');
    expect(videos.map((row) => row.quality)).toEqual(['1080p', '720p', '144p']);
    const [best] = videos;
    // The most compatible codec first, the others as its versions, each with its own container's sound.
    expect(best).toMatchObject({ key: `youtube:${ID}:1080p`, codec: 'H.264', format: 'mp4', height: 1080, size: 82e6, audio: { url: expect.stringContaining('itag=140'), format: 'm4a', size: 2e6 }, duration: 120, title: 'Cats' });
    expect(best.variants.map((variant) => [variant.codec, variant.format, variant.audio && variant.audio.format])).toEqual([['H.264', 'mp4', 'm4a'], ['VP9', 'webm', 'weba'], ['AV1', 'mp4', 'm4a']]);
    expect(best.thumbnail).toBe('https://i.ytimg.com/vi/x/mq.jpg');
    // The sound alone, a row per container; the picture last.
    expect(rows.filter((row) => row.kind === 'audio').map((row) => [row.format, row.codec, row.quality])).toEqual([['m4a', 'AAC', '200 kbps'], ['weba', 'Opus', '180 kbps']]);
    expect(rows.at(-1)).toMatchObject({ key: `youtube:${ID}:thumbnail`, kind: 'image', url: `https://i.ytimg.com/vi/${ID}/maxresdefault.jpg` });
  });

  it('the original sound over a dubbed or "stable volume" one; each language a row of its own', () => {
    const track = (id, displayName, audioIsDefault) => ({ audioTrack: { id, displayName, audioIsDefault } });
    const rows = youtubeMedia(player([
      video(137, 1080, MP4, 80e6),
      sound(140, M4A, 3e6, { ...track('de.4', 'German', false) }),
      sound(140, M4A, 2e6, { ...track('en.4', 'English original', true), isDrc: true }),
      sound(140, M4A, 2.5e6, { ...track('en.4', 'English original', true) }),
    ]));
    expect(rows[0].audio.size).toBe(2.5e6);
    expect(rows.filter((row) => row.kind === 'audio').map((row) => row.title)).toEqual(['Cats (German)', 'Cats (English original)']);
  });

  it('no sound at all: the video says so; only muxed formats: those', () => {
    expect(youtubeMedia(player([video(137, 1080, MP4, 80e6), sound(140, M4A, 2e6)]))[0].videoOnly).toBeUndefined();
    const muxed = youtubeMedia(player([]));
    expect(muxed.filter((row) => row.kind === 'video')).toEqual([expect.objectContaining({ quality: '360p', format: 'mp4', size: 5e6, codec: 'H.264' })]);
  });

  it('the captions as WebVTT, YouTube’s own marked automatic; a song named "Artist - Title"', () => {
    const rows = youtubeMedia(player([sound(140, M4A, 2e6)], {
      videoDetails: { videoId: ID, title: 'Song', author: 'Singer - Topic', lengthSeconds: '200' },
      captions: { playerCaptionsTracklistRenderer: { captionTracks: [
        { baseUrl: 'https://www.youtube.com/api/timedtext?v=x&lang=en', languageCode: 'en', name: { simpleText: 'English' } },
        { baseUrl: 'https://www.youtube.com/api/timedtext?v=x&lang=de', languageCode: 'de', kind: 'asr', name: { runs: [{ text: 'German (auto)' }] } },
        { baseUrl: 'https://evil.example/timedtext?', languageCode: 'fr' },
      ] } },
    }), { music: true });
    expect(rows.filter((row) => row.kind === 'subtitle').map((row) => [row.key, row.url, row.title, !!row.automatic])).toEqual([
      [`youtube:${ID}:subtitle:en`, 'https://www.youtube.com/api/timedtext?v=x&lang=en&fmt=vtt', 'Singer - Song (English)', false],
      [`youtube:${ID}:subtitle:de:auto`, 'https://www.youtube.com/api/timedtext?v=x&lang=de&fmt=vtt', 'Singer - Song (German (auto))', true],
    ]);
  });

  it('nothing for a live stream, a video that can’t be played, or formats from elsewhere or cut short', () => {
    expect(youtubeMedia(player([video(137, 1080, MP4, 8e6)], { playabilityStatus: { status: 'LOGIN_REQUIRED' } }))).toEqual([]);
    expect(youtubeMedia({ ...player([video(137, 1080, MP4, 8e6)]), videoDetails: { videoId: ID, isLive: true } })).toEqual([]);
    const rows = youtubeMedia(player([video(137, 1080, MP4, 8e6, { url: 'https://evil.example/v' }), video(136, 720, MP4, 4e6, { approxDurationMs: '10000' }), video(135, 480, MP4, 2e6)]));
    expect(rows.filter((row) => row.kind === 'video').map((row) => row.quality)).toEqual(['480p']);
  });
});

describe('the API', () => {
  it('asks for the player without cookies, with a visitor id, kept for the next call', async () => {
    const fetch = vi.fn(async (url) => (String(url).includes('sw.js_data') ? { ok: true, text: async () => `)]}'\n[[0,0,[["","","","","","","","","","","","","","CgtWaXNpdG9ySWQxMjM0NTY3ODkw"]]]]` } : json({ ok: 1 })));
    await youtubePlayer(ID, { fetch, music: true });
    await youtubePlayer(ID, { fetch });
    expect(fetch.mock.calls.filter(([url]) => String(url).includes('sw.js_data'))).toHaveLength(1);
    const [url, init] = fetch.mock.calls[1];
    expect(url).toBe('https://music.youtube.com/youtubei/v1/player?prettyPrint=false');
    expect(init).toMatchObject({ method: 'POST', credentials: 'omit', headers: { 'X-Goog-Visitor-Id': 'CgtWaXNpdG9ySWQxMjM0NTY3ODkw' } });
    expect(JSON.parse(init.body)).toMatchObject({ videoId: ID, context: { client: { clientName: 'VISIONOS', visitorData: 'CgtWaXNpdG9ySWQxMjM0NTY3ODkw' } } });
    expect(fetch.mock.calls[2][0]).toBe('https://www.youtube.com/youtubei/v1/player?prettyPrint=false');
  });

  it('a refused call throws', async () => {
    const fetch = vi.fn(async () => ({ ok: false, status: 403, text: async () => '' }));
    await expect(youtubePlayer(ID, { fetch })).rejects.toThrow('HTTP 403');
  });
});

describe('finding a song on YouTube Music', () => {
  const artist = (text) => ({ text, navigationEndpoint: { browseEndpoint: { browseEndpointContextSupportedConfigs: { browseEndpointContextMusicConfig: { pageType: 'MUSIC_PAGE_TYPE_ARTIST' } } } } });
  const song = (videoId, title, artists, length) => ({ musicResponsiveListItemRenderer: {
    playlistItemData: { videoId },
    flexColumns: [
      { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: title }] } } },
      { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'Song' }, { text: ' • ' }, ...artists.flatMap((name, i) => (i ? [{ text: ' & ' }, artist(name)] : [artist(name)])), { text: ' • ' }, { text: 'Album' }, { text: ' • ' }, { text: length }] } } },
    ],
  } });
  const ANSWER = { contents: { tabs: [{ shelf: [song('live0000000', 'Halo (Live)', ['Beyoncé'], '6:10'), song('cover000000', 'Halo', ['Someone Else'], '3:40'), song('halo0000000', 'Halo', ['Beyoncé'], '3:45')] }] } };

  it('reads the songs of a search', () => {
    expect(musicSearchResults(ANSWER)).toEqual([
      { videoId: 'live0000000', title: 'Halo (Live)', artists: ['Beyoncé'], duration: 370 },
      { videoId: 'cover000000', title: 'Halo', artists: ['Someone Else'], duration: 220 },
      { videoId: 'halo0000000', title: 'Halo', artists: ['Beyoncé'], duration: 225 },
    ]);
  });

  it('picks the same title, artist and length: not a live version or another singer’s', () => {
    expect(matchTrack({ title: 'Halo', artists: ['Beyonce'], duration: 224 }, musicSearchResults(ANSWER)).videoId).toBe('halo0000000');
    expect(matchTrack({ title: 'Something else entirely', artists: ['Beyoncé'], duration: 224 }, musicSearchResults(ANSWER))).toBe(null);
  });

  it('searches songs only, by artists and title', async () => {
    const fetch = vi.fn(async (url) => (String(url).includes('sw.js_data') ? { ok: false, text: async () => '' } : json(ANSWER)));
    expect(await findOnYoutubeMusic({ title: 'Halo', artists: ['Beyoncé'], duration: 225 }, { fetch })).toBe('halo0000000');
    const [url, init] = fetch.mock.calls.at(-1);
    expect(url).toBe('https://music.youtube.com/youtubei/v1/search?prettyPrint=false');
    expect(JSON.parse(init.body)).toMatchObject({ query: 'Beyoncé Halo', params: expect.any(String), context: { client: { clientName: 'WEB_REMIX' } } });
  });
});

describe('youtubePlaylist', () => {
  const lockup = (contentId, title, badge) => ({ lockupViewModel: { contentId, contentType: 'LOCKUP_CONTENT_TYPE_VIDEO', metadata: { lockupMetadataViewModel: { title: { content: title } } }, contentImage: { thumbnailBadgeViewModel: { text: badge } } } });

  it('reads the videos of every page, without repeats; mixes aren’t read', async () => {
    const pages = [
      { header: { pageHeaderViewModel: { title: { content: 'Mix of cats' } } }, items: [lockup('aaaaaaaaaaa', 'One', '1:05'), lockup('bbbbbbbbbbb', 'Two', '10:00'), { lockupViewModel: { contentId: 'PLother', contentType: 'LOCKUP_CONTENT_TYPE_PLAYLIST' } }], next: { continuationCommand: { token: 'more' } } },
      { items: [lockup('bbbbbbbbbbb', 'Two', '10:00'), { playlistVideoRenderer: { videoId: 'ccccccccccc', title: { runs: [{ text: 'Three' }] }, lengthSeconds: '42' } }] },
    ];
    const fetch = vi.fn(async (url) => (String(url).includes('sw.js_data') ? { ok: false, text: async () => '' } : json(pages.shift())));
    expect(await youtubePlaylist('PLcats12345', { fetch })).toEqual({ title: 'Mix of cats', entries: [
      { videoId: 'aaaaaaaaaaa', title: 'One', duration: 65 }, { videoId: 'bbbbbbbbbbb', title: 'Two', duration: 600 }, { videoId: 'ccccccccccc', title: 'Three', duration: 42 },
    ] });
    expect(JSON.parse(fetch.mock.calls.at(-1)[1].body)).toMatchObject({ continuation: 'more' });
    expect(await youtubePlaylist('RDmix1234567', { fetch })).toEqual({ title: '', entries: [] });
  });
});
