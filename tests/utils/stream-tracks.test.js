// utils/stream-tracks.js: what the picker lists for a stream (variants, sound and subtitle tracks, DRM), the choice made from
// the user's preferences, the size it comes to, the container it goes in, and language tags.
import { describe, it, expect, vi } from 'vitest';
import { languageCode, sameLanguage, fitsMp4, readStreamTracks, pickTracks, chosenSize, containerFor } from '../../utils/stream-tracks.js';

const MASTER = [
  '#EXTM3U',
  '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aac",NAME="English",LANGUAGE="en",DEFAULT=YES,AUTOSELECT=YES,CHANNELS="2",URI="audio/en.m3u8"',
  '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aac",NAME="Ελληνικά",LANGUAGE="el",CHANNELS="6",URI="audio/el.m3u8"',
  '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="English",LANGUAGE="en",URI="subs/en.m3u8"',
  '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="English (forced)",LANGUAGE="en",FORCED=YES,URI="subs/en-forced.m3u8"',
  '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="Deutsch",LANGUAGE="de",URI="subs/de.m3u8"',
  '#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360,CODECS="avc1.4d401e,mp4a.40.2",FRAME-RATE=25,AUDIO="aac",SUBTITLES="subs"',
  '360.m3u8',
  '#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080,CODECS="avc1.640028,mp4a.40.2",FRAME-RATE=50,AUDIO="aac",SUBTITLES="subs"',
  '1080.m3u8',
  '#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1280x720,CODECS="avc1.64001f,mp4a.40.2",FRAME-RATE=50,AUDIO="aac",SUBTITLES="subs"',
  '720.m3u8',
].join('\n');
const MEDIA = (ended = true) => ['#EXTM3U', '#EXT-X-TARGETDURATION:10', '#EXTINF:10,', '0.ts', '#EXTINF:10,', '1.ts', ...(ended ? ['#EXT-X-ENDLIST'] : [])].join('\n');
const MPD = [
  '<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT60S"><Period>',
  '<AdaptationSet contentType="video" mimeType="video/mp4"><ContentProtection schemeIdUri="urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed"/>',
  '<Representation id="v1" bandwidth="3000000" width="1280" height="720" codecs="avc1.64001f" frameRate="30000/1001"><BaseURL>v1.mp4</BaseURL></Representation></AdaptationSet>',
  '<AdaptationSet contentType="audio" mimeType="audio/mp4" lang="fr"><Role schemeIdUri="urn:mpeg:dash:role:2011" value="main"/><Label>Français</Label>',
  '<Representation id="a1" bandwidth="128000" codecs="mp4a.40.2"><AudioChannelConfiguration schemeIdUri="urn:mpeg:dash:23003:3:audio_channel_configuration:2011" value="2"/><BaseURL>a1.mp4</BaseURL></Representation></AdaptationSet>',
  '<AdaptationSet contentType="text" mimeType="text/vtt" lang="es"><Representation id="t1" bandwidth="1000"><BaseURL>es.vtt</BaseURL></Representation></AdaptationSet>',
  '</Period></MPD>',
].join('');
const server = (files) => vi.fn(async (url) => (files[url] === undefined ? new Response('', { status: 404 }) : new Response(files[url])));

describe('language tags', () => {
  it('names a language in the three letters of ISO 639-2/T', () => {
    expect(languageCode('en')).toBe('eng');
    expect(languageCode('pt-BR')).toBe('por');
    expect(languageCode('zh_Hant')).toBe('zho');
    expect(languageCode('EL')).toBe('ell');
    expect(languageCode('ger')).toBe('deu');
    expect(languageCode('fra')).toBe('fra');
    expect(languageCode('')).toBe('und');
    expect(languageCode('mul')).toBe('und');
    expect(languageCode('english')).toBe('und');
  });
  it('knows two tags of one language', () => {
    expect(sameLanguage('en-GB', 'eng')).toBe(true);
    expect(sameLanguage('de', 'ger')).toBe(true);
    expect(sameLanguage('en', 'el')).toBe(false);
    expect(sameLanguage('', '')).toBe(false);
  });
});

describe('fitsMp4', () => {
  it('takes the usual codecs and refuses those MP4 doesn’t hold', () => {
    expect(fitsMp4(['avc1.64001f', 'mp4a.40.2', 'ec-3', 'wvtt'])).toBe(true);
    expect(fitsMp4(['hvc1.1.6.L93.B0,mp4a.40.2', ''])).toBe(true);
    expect(fitsMp4(['vp8', 'vorbis'])).toBe(false);
  });
});

describe('readStreamTracks', () => {
  it('lists an HLS master’s variants (highest first), sound and subtitle tracks, sizes from the best variant’s length', async () => {
    const fetch = server({ 'https://a.com/master.m3u8': MASTER, 'https://a.com/1080.m3u8': MEDIA() });
    const model = await readStreamTracks('https://a.com/master.m3u8', { fetch });
    expect(model).toMatchObject({ format: 'hls', live: false, duration: 20, drm: [], protected: false });
    expect(model.videos.map((video) => [video.height, video.frameRate, video.codecs, video.audioCodecs])).toEqual([[1080, 50, 'avc1.640028', 'mp4a.40.2'], [720, 50, 'avc1.64001f', 'mp4a.40.2'], [360, 25, 'avc1.4d401e', 'mp4a.40.2']]);
    expect(model.videos[0].size).toBe(12_500_000);
    expect(model.audios.map((audio) => [audio.language, audio.name, audio.channels, audio.codecs, audio.default])).toEqual([['en', 'English', 2, 'mp4a.40.2', true], ['el', 'Ελληνικά', 6, 'mp4a.40.2', false]]);
    expect(model.subtitles.map((track) => [track.language, track.forced, track.url])).toEqual([['en', false, 'https://a.com/subs/en.m3u8'], ['en', true, 'https://a.com/subs/en-forced.m3u8'], ['de', false, 'https://a.com/subs/de.m3u8']]);
  });
  it('says when an HLS stream is live (no length) or DRM-protected', async () => {
    const live = await readStreamTracks('https://a.com/master.m3u8', { fetch: server({ 'https://a.com/master.m3u8': MASTER, 'https://a.com/1080.m3u8': MEDIA(false) }) });
    expect(live).toMatchObject({ live: true, duration: 0 });
    expect(live.videos[0].size).toBe(0);
    const locked = ['#EXTM3U', '#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://k",KEYFORMAT="com.apple.streamingkeydelivery"', '#EXTINF:10,', '0.ts', '#EXT-X-ENDLIST'].join('\n');
    expect(await readStreamTracks('https://a.com/media.m3u8', { fetch: server({ 'https://a.com/media.m3u8': locked }) })).toMatchObject({ protected: true, drm: ['fairplay'] });
  });
  it('lists a DASH manifest’s representations with their protection, label and role', async () => {
    const model = await readStreamTracks('https://a.com/m.mpd', { fetch: server({ 'https://a.com/m.mpd': MPD }) });
    expect(model).toMatchObject({ format: 'dash', duration: 60, drm: ['widevine'], protected: true });
    expect(model.videos[0]).toMatchObject({ id: 'v1', height: 720, frameRate: 29.97, protected: true });
    expect(model.audios[0]).toMatchObject({ id: 'a1', language: 'fr', name: 'Français', channels: 2, default: true, protected: false });
    expect(model.subtitles[0]).toMatchObject({ id: 't1', language: 'es', format: 'vtt', segmented: false, url: 'https://a.com/es.vtt' });
  });
  it('rejects what is no stream', async () => {
    await expect(readStreamTracks('https://a.com/x', { fetch: server({ 'https://a.com/x': '<html>' }) })).rejects.toThrow('not a stream');
  });
});

describe('pickTracks', () => {
  const model = {
    format: 'hls', duration: 100,
    videos: [{ id: 'v0', height: 1080, bandwidth: 5e6, codecs: 'avc1', audioCodecs: 'mp4a.40.2', audioGroup: 'aac', subtitleGroup: 'subs' }, { id: 'v1', height: 720, bandwidth: 2e6, codecs: 'avc1', audioCodecs: 'mp4a.40.2', audioGroup: 'aac', subtitleGroup: 'subs' }],
    audios: [{ id: 'a0', language: 'en', group: 'aac', default: true, codecs: 'mp4a.40.2' }, { id: 'a1', language: 'el', group: 'aac', codecs: 'mp4a.40.2' }],
    subtitles: [{ id: 's0', language: 'en', forced: true, group: 'subs' }, { id: 's1', language: 'en', group: 'subs' }, { id: 's2', language: 'de', group: 'subs' }],
  };
  it('chooses the best picture and the default sound, no subtitles, with no preferences (“Best”)', () => {
    expect(pickTracks(model)).toEqual({ video: 'v0', audios: ['a0'], subtitles: [] });
  });
  it('follows the preferred sound language, subtitle languages (not a forced track) and largest picture', () => {
    expect(pickTracks(model, { audioLanguage: 'ell', subtitleLanguages: ['de', 'en-US', 'ja'], maxHeight: 720 })).toEqual({ video: 'v1', audios: ['a1'], subtitles: ['s2', 's1'] });
  });
  it('takes the smallest picture when none is small enough, and never a protected one', () => {
    expect(pickTracks(model, { maxHeight: 240 }).video).toBe('v1');
    expect(pickTracks({ ...model, videos: [{ ...model.videos[0], protected: true }, model.videos[1]] }).video).toBe('v1');
  });
  it('comes to a size, and a container that holds it', () => {
    expect(chosenSize(model, { video: 'v1', audios: ['a0'], subtitles: [] })).toBe(25_000_000);
    expect(chosenSize({ ...model, duration: 0 }, { video: 'v1', audios: [], subtitles: [] })).toBe(0);
    expect(containerFor(model, { video: 'v0', audios: ['a0'], subtitles: [] })).toBe('mp4');
    expect(containerFor(model, { video: 'v0', audios: ['a0', 'a1'], subtitles: [] })).toBe('mkv');
    expect(containerFor(model, { video: 'v0', audios: ['a0'], subtitles: ['s1'] })).toBe('mkv');
    expect(containerFor(model, { video: 'v0', audios: ['a0'], subtitles: ['s1'] }, 'mp4')).toBe('mp4');
    expect(containerFor({ ...model, videos: [{ id: 'v0', codecs: 'vp8' }] }, { video: 'v0', audios: [], subtitles: [] }, 'mp4')).toBe('mkv');
  });
});
