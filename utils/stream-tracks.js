// A stream's tracks, as the media downloader's picker shows them (switcher.js) and the download page fetches them
// (download.js): an HLS master playlist's variants and its audio and subtitle renditions (#EXT-X-MEDIA), a DASH manifest's
// video, audio and text representations, each with what tells them apart (resolution, bit rate, codec, frame rate, about
// how large; language, name, channels), whether it is DRM-protected, and the choice made by default from the user's
// preferences (the language of the sound, those of the subtitles, the largest picture). No chrome.* here; `fetch` is passed in.
import { parseM3u8, parseMpd, isM3u8, isMpd, estimatedSize, drmSystems } from './streams.js';
import { joinVttParts, subtitleFormat } from './subtitles.js';

// ISO 639-1 → ISO 639-2/T, for the languages a stream names in two letters ("en", "pt-BR").
const LANGUAGES = {
  af: 'afr', am: 'amh', ar: 'ara', az: 'aze', be: 'bel', bg: 'bul', bn: 'ben', bs: 'bos', ca: 'cat', cs: 'ces', cy: 'cym', da: 'dan', de: 'deu',
  el: 'ell', en: 'eng', es: 'spa', et: 'est', eu: 'eus', fa: 'fas', fi: 'fin', fil: 'fil', fr: 'fra', ga: 'gle', gl: 'glg', gu: 'guj', he: 'heb',
  hi: 'hin', hr: 'hrv', hu: 'hun', hy: 'hye', id: 'ind', is: 'isl', it: 'ita', ja: 'jpn', ka: 'kat', kk: 'kaz', km: 'khm', kn: 'kan', ko: 'kor',
  lt: 'lit', lv: 'lav', mk: 'mkd', ml: 'mal', mn: 'mon', mr: 'mar', ms: 'msa', mt: 'mlt', my: 'mya', nb: 'nob', ne: 'nep', nl: 'nld', nn: 'nno',
  no: 'nor', pa: 'pan', pl: 'pol', pt: 'por', ro: 'ron', ru: 'rus', si: 'sin', sk: 'slk', sl: 'slv', sq: 'sqi', sr: 'srp', sv: 'swe', sw: 'swa',
  ta: 'tam', te: 'tel', th: 'tha', tl: 'tgl', tr: 'tur', uk: 'ukr', ur: 'urd', uz: 'uzb', vi: 'vie', zh: 'zho', zu: 'zul',
};
// ISO 639-2/B codes (some files and streams use them) → the /T ones.
const BIBLIOGRAPHIC = { alb: 'sqi', arm: 'hye', baq: 'eus', bur: 'mya', chi: 'zho', cze: 'ces', dut: 'nld', fre: 'fra', geo: 'kat', ger: 'deu', gre: 'ell', ice: 'isl', mac: 'mkd', may: 'msa', per: 'fas', rum: 'ron', slo: 'slk', wel: 'cym' };

/** A language tag ("en", "en-US", "pt_BR", "ger", "eng") as an ISO 639-2/T code ("eng"), 'und' when it names none. */
export function languageCode(tag) {
  const primary = String(tag || '').trim().toLowerCase().split(/[-_]/)[0];
  if (LANGUAGES[primary]) return LANGUAGES[primary];
  if (BIBLIOGRAPHIC[primary]) return BIBLIOGRAPHIC[primary];
  return /^[a-z]{3}$/.test(primary) && primary !== 'mul' ? primary : 'und';
}
/** Whether two language tags name the same language ("en-GB" and "eng" do). */
export const sameLanguage = (first, second) => languageCode(first) !== 'und' && languageCode(first) === languageCode(second);

// What MP4 holds (RFC 6381 codec names, as playlists give them).
const MP4_CODECS = /^(avc[13]|hvc1|hev1|dvh[1e]|av01|vp09|mp4a|ac-3|ec-3|opus|flac|mp3|alac|wvtt|stpp)/i;
/** Whether MP4 can hold these codecs ("avc1.64001f", "mp4a.40.2"...); an unnamed one is taken as one it can. */
export const fitsMp4 = (codecs) => codecs.filter(Boolean).flatMap((codec) => String(codec).split(',')).every((codec) => MP4_CODECS.test(codec.trim()));

const AUDIO_CODEC = /^(mp4a|ac-3|ec-3|opus|flac|mp3|alac|vorbis|dtsc|dtse)/i;
const VIDEO_CODEC = /^(avc|hvc|hev|dvh|av01|vp0?[89]|mp4v)/i;
const codecsOf = (text, pattern) => String(text || '').split(',').map((codec) => codec.trim()).filter((codec) => pattern.test(codec));
const TRACKS_MAX = 40;

/**
 * What a stream has, read from its playlist or manifest:
 *   { format: 'hls' | 'dash', live, duration (0: unknown or live), drm: [systems], protected (the picture is),
 *     videos:    [{ id, url, width, height, bandwidth, codecs, audioCodecs, frameRate, audioGroup, subtitleGroup, size, protected }],
 *     audios:    [{ id, url, language, name, channels, codecs, group, default, protected }],
 *     subtitles: [{ id, url, language, name, forced, format ('vtt' | 'ttml'), segmented, protected }] }
 * Videos highest first. An HLS master's best variant is read too, for the length and whether it is live or protected.
 */
export async function readStreamTracks(url, { fetch: fetchImplementation, now = Date.now() }) {
  const read = async (address) => {
    const response = await fetchImplementation(address, { credentials: 'include', cache: 'no-store' });
    if (!response.ok) throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status });
    return (await response.text()).slice(0, 4_000_000);
  };
  const text = await read(url);
  if (isM3u8(text)) return hlsTracks(parseM3u8(text, url), url, read);
  if (isMpd(text)) return dashTracks(parseMpd(text, url, { now }));
  throw new Error('not a stream');
}

async function hlsTracks(playlist, url, read) {
  if (playlist.type === 'media') {
    return {
      format: 'hls', live: playlist.live, duration: playlist.live ? 0 : playlist.duration, drm: playlist.drm, protected: playlist.protected,
      videos: [{ id: 'v0', url, width: 0, height: 0, bandwidth: 0, codecs: '', audioCodecs: '', frameRate: 0, audioGroup: '', subtitleGroup: '', size: 0, protected: playlist.protected }],
      audios: [], subtitles: [],
    };
  }
  const best = playlist.variants[0];
  if (!best) throw new Error('empty playlist');
  const media = parseM3u8(await read(best.url), best.url);
  const duration = media.live ? 0 : media.duration;
  const drm = drmSystems([...playlist.drm, ...(media.drm || [])]);
  const videos = playlist.variants.slice(0, TRACKS_MAX).map((variant, index) => ({
    id: `v${index}`, url: variant.url, width: variant.width, height: variant.height, bandwidth: variant.bandwidth,
    codecs: codecsOf(variant.codecs, VIDEO_CODEC).join(','), audioCodecs: codecsOf(variant.codecs, AUDIO_CODEC).join(','), frameRate: variant.frameRate,
    audioGroup: variant.audio, subtitleGroup: variant.subtitles, size: estimatedSize(variant.bandwidth, duration), protected: drm.length > 0,
  }));
  const audioCodec = (group) => (videos.find((video) => video.audioGroup === group) || {}).audioCodecs || '';
  return {
    format: 'hls', live: media.live, duration, drm, protected: drm.length > 0, videos,
    audios: playlist.audios.slice(0, TRACKS_MAX).map((track, index) => ({
      id: `a${index}`, url: track.url, language: track.language, name: track.name, channels: track.channels, codecs: audioCodec(track.group).split(',')[0] || '',
      group: track.group, default: track.default, protected: drm.length > 0,
    })),
    subtitles: playlist.subtitles.slice(0, TRACKS_MAX).map((track, index) => ({
      id: `s${index}`, url: track.url, language: track.language, name: track.name, forced: track.forced, format: 'vtt', segmented: true, group: track.group, protected: false,
    })),
  };
}

function dashTracks(manifest) {
  const duration = manifest.live ? 0 : manifest.duration;
  const of = (kind) => manifest.representations.filter((entry) => entry.kind === kind).slice(0, TRACKS_MAX);
  const idOf = (entry, prefix, index) => entry.id || `${prefix}${index}`;
  const audios = of('audio');
  const bestAudio = audios.reduce((best, entry) => Math.max(best, entry.bandwidth), 0);
  const videos = of('video').map((entry, index) => ({
    id: idOf(entry, 'v', index), url: entry.url || '', width: entry.width, height: entry.height, bandwidth: entry.bandwidth, codecs: entry.codecs, audioCodecs: '',
    frameRate: entry.frameRate, audioGroup: '', subtitleGroup: '', size: estimatedSize(entry.bandwidth + bestAudio, duration), protected: entry.protected,
  }));
  return {
    format: 'dash', live: manifest.live, duration, drm: manifest.drm, protected: videos.length ? videos.every((video) => video.protected) : manifest.protected, videos,
    audios: audios.map((entry, index) => ({
      id: idOf(entry, 'a', index), url: entry.url || '', language: entry.language, name: entry.label, channels: entry.channels, codecs: entry.codecs,
      group: '', default: entry.role === 'main', protected: entry.protected, bandwidth: entry.bandwidth,
    })),
    subtitles: of('subtitle').map((entry, index) => ({
      id: idOf(entry, 's', index), url: entry.url || '', language: entry.language, name: entry.label, forced: entry.role === 'forced-subtitle',
      format: /ttml|stpp|xml/i.test(`${entry.mime} ${entry.codecs}`) ? 'ttml' : 'vtt', segmented: !!entry.segments, protected: entry.protected,
    })),
  };
}

/**
 * The tracks chosen at first: { video, audios: [ids], subtitles: [ids] }. The picture: the largest unprotected one up to
 * `maxHeight` (0: the largest); the sound: one in `audioLanguage` that goes with that picture, else its default, else
 * its first; the subtitles: one in each of `subtitleLanguages` (not a forced one when there is another).
 */
export function pickTracks(model, { audioLanguage = '', subtitleLanguages = [], maxHeight = 0 } = {}) {
  const videos = model.videos.filter((video) => !video.protected);
  const fitting = maxHeight > 0 ? videos.filter((video) => !video.height || video.height <= maxHeight) : videos;
  const video = fitting[0] || videos[videos.length - 1] || null;
  const usable = model.audios.filter((audio) => !audio.protected && (!video || !video.audioGroup || audio.group === video.audioGroup));
  const audio = (audioLanguage && usable.find((entry) => sameLanguage(entry.language, audioLanguage))) || usable.find((entry) => entry.default) || usable[0] || null;
  const subtitles = [];
  for (const language of subtitleLanguages) {
    const matching = model.subtitles.filter((entry) => !entry.protected && sameLanguage(entry.language, language) && (!video || !video.subtitleGroup || !entry.group || entry.group === video.subtitleGroup));
    const chosen = matching.find((entry) => !entry.forced) || matching[0];
    if (chosen && !subtitles.includes(chosen.id)) subtitles.push(chosen.id);
  }
  return { video: video ? video.id : null, audios: audio ? [audio.id] : [], subtitles };
}

/** About how large the chosen picture and sound are, in bytes (0: unknown, a live stream). */
export function chosenSize(model, choice) {
  if (!model.duration) return 0;
  const video = model.videos.find((entry) => entry.id === choice.video);
  const audioBits = choice.audios.reduce((sum, id) => sum + ((model.audios.find((entry) => entry.id === id) || {}).bandwidth || 0), 0);
  return estimatedSize((video ? video.bandwidth : 0) + (model.format === 'dash' ? audioBits : 0), model.duration);
}

/**
 * The container the chosen tracks go in: 'mp4' when MP4 holds every codec and no more than one sound track and the subtitles
 * are few, else 'mkv' (any codec, any number of tracks). `wanted`: the user's choice ('auto', 'mkv', 'mp4').
 */
export function containerFor(model, choice, wanted = 'auto') {
  if (wanted === 'mkv') return 'mkv';
  const video = model.videos.find((entry) => entry.id === choice.video);
  const audios = model.audios.filter((entry) => choice.audios.includes(entry.id));
  const codecs = [video ? video.codecs : '', video ? video.audioCodecs : '', ...audios.map((entry) => entry.codecs)];
  const fits = fitsMp4(codecs);
  if (wanted === 'mp4') return fits ? 'mp4' : 'mkv';
  return fits && audios.length <= 1 && !choice.subtitles.length ? 'mp4' : 'mkv';
}

const SUBTITLE_PARTS_MAX = 3000;
/**
 * A subtitle track's text: a file as it is (WebVTT, SRT, TTML), or the WebVTT parts of a segmented one (an HLS subtitle
 * playlist; a DASH text representation of `streamUrl`'s manifest, by its id) joined into one WebVTT, each part placed on the
 * video's time (X-TIMESTAMP-MAP). Throws 'not subtitles' for parts that aren't text (TTML in fMP4).
 */
export async function readSubtitleTrack(track, { fetch: fetchImplementation, streamUrl = '', format = 'hls', now = Date.now() }) {
  const read = async (address) => {
    const response = await fetchImplementation(address, { credentials: 'include', cache: 'no-store' });
    if (!response.ok) throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status });
    return response.text();
  };
  let urls;
  if (format === 'dash' && track.segmented) {
    const manifest = parseMpd(await read(streamUrl), streamUrl, { now });
    const entry = manifest.representations.find((candidate) => candidate.id === track.id && candidate.kind === 'subtitle');
    if (!entry || !entry.segments) throw new Error('not subtitles');
    urls = entry.segments.filter((segment) => !segment.init).map((segment) => segment.url);
  } else {
    const text = await read(track.url);
    if (!isM3u8(text)) return text;
    const playlist = parseM3u8(text, track.url);
    if (playlist.type !== 'media') throw new Error('not subtitles');
    urls = playlist.segments.map((segment) => segment.url);
  }
  const parts = [];
  for (const url of urls.slice(0, SUBTITLE_PARTS_MAX)) {
    const part = await read(url);
    if (!subtitleFormat(part)) throw new Error('not subtitles');
    parts.push(part);
  }
  return joinVttParts(parts);
}

/**
 * The chosen picture and sound as a live recording's tracks (utils/record-host.js): an HLS one's own media playlists, a
 * DASH one's manifest with the representation's id. Protected ones are left out; a sound the picture's variant carries
 * already (no playlist of its own) isn't a track of its own.
 */
export function recordingTracks(model, choice, streamUrl) {
  const video = model.videos.find((entry) => entry.id === choice.video && !entry.protected);
  const audios = model.audios.filter((entry) => choice.audios.includes(entry.id) && !entry.protected);
  const track = (entry, kind) => (model.format === 'dash'
    ? { url: streamUrl, kind, representation: entry.id, language: entry.language || '', name: entry.name || '' }
    : { url: entry.url, kind, language: entry.language || '', name: entry.name || '' });
  return [
    ...(video ? [track(video, 'video')] : []),
    ...audios.filter((entry) => model.format === 'dash' || (entry.url && (!video || entry.url !== video.url))).map((entry) => track(entry, 'audio')),
  ].filter((entry) => entry.url);
}
