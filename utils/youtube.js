// YouTube's own API (InnerTube), read the way yt-dlp reads it, for the media downloader (utils/media-downloads.js):
//   - a video's formats come from the player of YouTube's visionOS app, which gives every format (up to 8K) a direct address:
//     the web player's need YouTube's code to decipher them, or come only as a SABR stream, which can't be saved as a file;
//   - each quality (height, frame rate, HDR) is one row: its video joined with the best sound of the same container when it
//     is downloaded (MP4 + AAC, WebM + Opus: utils/mux.js), the most compatible codec first (H.264, VP9, AV1) and the
//     others as the row's versions; the sound is a row of its own (one per container and language);
//   - songs on services that encrypt theirs (Spotify, Deezer) are looked up on YouTube Music, spotDL's way: its song search,
//     the result closest in title, artists and length.
// `fetch` is passed in (the background's own; the tests give a fake one). No chrome.*.

const PLAYER_CLIENT = Object.freeze({
  clientName: 'VISIONOS', clientVersion: '1.02', deviceMake: 'Apple', deviceModel: 'RealityDevice17,1', osName: 'visionOS', osVersion: '26.5.23O471',
  userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15',
});
const PLAYER_CLIENT_NUMBER = '101';
const MUSIC_CLIENT = Object.freeze({ clientName: 'WEB_REMIX', clientVersion: '1.20250310.01.00' });
const MUSIC_CLIENT_NUMBER = '67';
const WEB_CLIENT = Object.freeze({ clientName: 'WEB', clientVersion: '2.20250312.04.00' });
const WEB_CLIENT_NUMBER = '1';
const PLAYLIST_MAX = 200;
const PLAYLIST_PAGES = 2; // (100 videos a page)
const SONGS_FILTER = 'EgWKAQIIAWoKEAkQBRAKEAMQBA==';
const VISITOR_MILLISECONDS = 6 * 3600 * 1000;
const CODECS = [[/^avc1/, 'H.264'], [/^(vp9|vp09)/, 'VP9'], [/^av01/, 'AV1'], [/^mp4a/, 'AAC'], [/^opus/, 'Opus'], [/^ec-3/, 'E-AC-3'], [/^ac-3/, 'AC-3']];
const VIDEO_CODEC_ORDER = ['H.264', 'VP9', 'AV1'];
const SOUND_CODEC = { mp4: 'AAC', webm: 'Opus' };
const MATCH_MAX_SECONDS_APART = 30;

/** The video a YouTube address is of (watch, youtu.be, Shorts, embeds, live, YouTube Music), or ''. */
export function youtubeVideoId(url) {
  let parsed;
  try { parsed = new URL(url); } catch { return ''; }
  const host = parsed.hostname.replace(/^(www|m)\./, '');
  let id = '';
  if (host === 'youtu.be') id = parsed.pathname.slice(1, 12);
  else if (/^((music\.)?youtube\.com|youtube-nocookie\.com)$/.test(host)) id = parsed.searchParams.get('v') || (/^\/(?:shorts|embed|live|v)\/([\w-]{11})/.exec(parsed.pathname) || [])[1] || '';
  return /^[\w-]{11}$/.test(id) ? id : '';
}

let visitor = { value: '', time: 0 };
/** The visitor id YouTube's API wants from a client without cookies (without one it asks to sign in), kept for hours. */
async function visitorData(fetchImplementation) {
  if (visitor.value && Date.now() - visitor.time < VISITOR_MILLISECONDS) return visitor.value;
  const response = await fetchImplementation('https://www.youtube.com/sw.js_data', { credentials: 'omit' });
  const text = response.ok ? await response.text() : '';
  let value = '';
  try { value = JSON.parse(text.replace(/^\)\]\}'\s*/, ''))[0][2][0][0][13]; } catch {}
  if (typeof value !== 'string' || !/^[\w%-]{20,}$/.test(value)) value = (/"(Cg[\w%-]{20,})"/.exec(text) || [])[1] || '';
  if (value) visitor = { value, time: Date.now() };
  return value;
}
/** For the tests: the visitor id forgotten. */
export function forgetVisitor() { visitor = { value: '', time: 0 }; }

async function innertube(fetchImplementation, host, endpoint, client, clientNumber, body) {
  const visitorId = await visitorData(fetchImplementation).catch(() => '');
  const response = await fetchImplementation(`https://${host}/youtubei/v1/${endpoint}?prettyPrint=false`, {
    method: 'POST', credentials: 'omit',
    // (Origin and Referer: sent through declarativeNetRequest by the caller's fetch; an extension's own Origin gets refused)
    headers: { 'Content-Type': 'application/json', Origin: `https://${host}`, Referer: `https://${host}/`, 'X-YouTube-Client-Name': clientNumber, 'X-YouTube-Client-Version': client.clientVersion, ...(visitorId ? { 'X-Goog-Visitor-Id': visitorId } : {}) },
    body: JSON.stringify({ context: { client: { ...client, hl: 'en', ...(visitorId ? { visitorData: visitorId } : {}) } }, ...body }),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

/** A video's player answer (its details and formats). `music`: asked of YouTube Music. */
export function youtubePlayer(videoId, { fetch: fetchImplementation, music = false }) {
  return innertube(fetchImplementation, music ? 'music.youtube.com' : 'www.youtube.com', 'player', PLAYER_CLIENT, PLAYER_CLIENT_NUMBER, {
    videoId, playbackContext: { contentPlaybackContext: { html5Preference: 'HTML5_PREF_WANTS' } }, contentCheckOk: true, racyCheckOk: true,
  });
}

// ------------------------------------------------------------------------------------------------- formats as rows
function describe(format) {
  const [mime, parameters = ''] = String(format.mimeType || '').split(';');
  const codecs = (/codecs="([^"]+)"/.exec(parameters) || [])[1] || '';
  const named = CODECS.find(([pattern]) => pattern.test(codecs));
  const audio = mime.startsWith('audio/');
  const container = mime.endsWith('/webm') ? 'webm' : 'mp4';
  return { format, audio, container, codec: named ? named[1] : codecs.split('.')[0].toUpperCase(), extension: audio ? (container === 'webm' ? 'weba' : 'm4a') : container };
}
const sizeOf = (entry) => Number(entry.format.contentLength) || 0;
const bitrateOf = (entry) => Number(entry.format.averageBitrate || entry.format.bitrate) || 0;
const trackOf = (entry) => (entry.format.audioTrack && entry.format.audioTrack.id) || '';

/**
 * A player answer as the Downloads list's rows: one video row per quality ({ url, audio: { url, format, size }, variants }:
 * downloaded and joined), then the sound rows. [] for a video that can't be played or is live (its stream is listed by the
 * page scan). `music`: a song, named "Artist - Title".
 */
export function youtubeMedia(response, { music = false } = {}) {
  const details = response && response.videoDetails;
  const streaming = response && response.streamingData;
  const playable = !response || !response.playabilityStatus || response.playabilityStatus.status === 'OK';
  if (!details || !streaming || !playable || details.isLive || !/^[\w-]{11}$/.test(details.videoId || '')) return [];
  const id = details.videoId;
  const duration = Number(details.lengthSeconds) || 0;
  const thumbnails = ((details.thumbnail && details.thumbnail.thumbnails) || []).filter((thumbnail) => thumbnail && /^https:/.test(thumbnail.url));
  const thumbnail = (thumbnails.find((entry) => entry.width >= 160) || thumbnails[thumbnails.length - 1] || {}).url || `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;
  const artist = String(details.author || '').replace(/ - Topic$/, '');
  const name = String(details.title || '');
  const title = music && artist && !name.toLowerCase().includes(artist.toLowerCase()) ? `${artist} - ${name}` : name;
  const whole = (format) => !(duration && Number(format.approxDurationMs) && Number(format.approxDurationMs) < duration * 500); // (yt-dlp: a damaged format)
  const usable = (format) => format && typeof format.url === 'string' && /^https:\/\/[\w.-]+\.googlevideo\.com\//.test(format.url) && whole(format);
  const adaptive = (streaming.adaptiveFormats || []).filter(usable).map(describe).filter((entry) => sizeOf(entry) > 0);
  const base = { duration, thumbnail, title, sources: ['page'] };

  // The sound: without the "stable volume" copies (DRC) when the plain one is there.
  const seen = new Set();
  const sounds = adaptive.filter((entry) => entry.audio).sort((first, second) => !!first.format.isDrc - !!second.format.isDrc).filter((entry) => {
    const key = `${entry.format.itag}:${trackOf(entry)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const original = sounds.find((entry) => entry.format.audioTrack && entry.format.audioTrack.audioIsDefault);
  const mainTrack = original ? trackOf(original) : sounds.length ? trackOf(sounds[0]) : '';
  const soundsOf = (container, track) => sounds.filter((entry) => entry.container === container && trackOf(entry) === track)
    .sort((first, second) => (second.codec === SOUND_CODEC[container]) - (first.codec === SOUND_CODEC[container]) || bitrateOf(second) - bitrateOf(first));
  const sound = { mp4: soundsOf('mp4', mainTrack)[0], webm: soundsOf('webm', mainTrack)[0] };

  const rows = [];
  const groups = new Map();
  for (const entry of adaptive.filter((candidate) => !candidate.audio)) {
    const label = String(entry.format.qualityLabel || `${entry.format.height || 0}p`).slice(0, 20);
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(entry);
  }
  for (const [label, entries] of groups) {
    const order = (entry) => (VIDEO_CODEC_ORDER.includes(entry.codec) ? VIDEO_CODEC_ORDER.indexOf(entry.codec) : VIDEO_CODEC_ORDER.length);
    const versions = entries.sort((first, second) => order(first) - order(second) || sizeOf(second) - sizeOf(first)).map((entry) => {
      const audio = sound[entry.container];
      return {
        height: Number(entry.format.height) || 0, width: Number(entry.format.width) || 0, codec: entry.codec, format: entry.extension, url: entry.format.url,
        size: sizeOf(entry) + (audio ? sizeOf(audio) : 0), bandwidth: bitrateOf(entry), quality: label,
        ...(audio ? { audio: { url: audio.format.url, format: audio.extension, size: sizeOf(audio) } } : sounds.length ? { videoOnly: true } : {}),
      };
    });
    const [first] = versions;
    rows.push({
      ...base, key: `youtube:${id}:${label}`, url: first.url, kind: 'video', format: first.format, size: first.size, height: first.height, width: first.width,
      quality: label, codec: first.codec, ...(first.audio ? { audio: first.audio } : {}), ...(first.videoOnly ? { videoOnly: true } : {}), ...(versions.length > 1 ? { variants: versions } : {}),
    });
  }
  if (!rows.length) {
    for (const entry of (streaming.formats || []).filter(usable).map(describe)) {
      const label = String(entry.format.qualityLabel || `${entry.format.height || 0}p`).slice(0, 20);
      rows.push({ ...base, key: `youtube:${id}:${label}`, url: entry.format.url, kind: 'video', format: entry.extension, size: sizeOf(entry), height: Number(entry.format.height) || 0, width: Number(entry.format.width) || 0, quality: label, codec: entry.codec, ...(sizeOf(entry) ? {} : { estimated: true }) });
    }
  }

  const tracks = [...new Set(sounds.map(trackOf))];
  for (const track of tracks) {
    const language = track && tracks.length > 1 ? String(sounds.find((entry) => trackOf(entry) === track).format.audioTrack.displayName || track).slice(0, 60) : '';
    for (const container of ['mp4', 'webm']) {
      const candidates = soundsOf(container, track);
      if (!candidates.length) continue;
      const versions = candidates.map((entry) => ({ bandwidth: bitrateOf(entry), codec: entry.codec, format: entry.extension, url: entry.format.url, size: sizeOf(entry) }));
      const [best] = versions;
      const kilobits = Math.round(best.bandwidth / 1000);
      rows.push({
        ...base, key: `youtube:${id}:audio:${best.format}:${track}`, url: best.url, kind: 'audio', format: best.format, size: best.size, bitrate: kilobits,
        quality: `${kilobits} kbps`, codec: best.codec, ...(language ? { title: `${title} (${language})` } : {}), ...(versions.length > 1 ? { variants: versions } : {}),
      });
    }
  }

  // The captions (the uploader's, and the ones YouTube makes: "auto"), as WebVTT; and the picture, at its largest.
  const captions = (((response.captions || {}).playerCaptionsTracklistRenderer || {}).captionTracks || []).slice(0, 40);
  for (const caption of captions) {
    if (!caption || typeof caption.baseUrl !== 'string' || !/^https:\/\/www\.youtube\.com\/api\/timedtext\?/.test(caption.baseUrl)) continue;
    const automatic = caption.kind === 'asr';
    const language = String(caption.languageCode || '').slice(0, 20);
    const label = String((caption.name && (caption.name.simpleText || textOf(caption.name.runs))) || language).slice(0, 60);
    rows.push({ ...base, key: `youtube:${id}:subtitle:${language}${automatic ? ':auto' : ''}`, url: `${caption.baseUrl}&fmt=vtt`, kind: 'subtitle', format: 'vtt', title: `${title} (${label})`, quality: language, ...(automatic ? { automatic: true } : {}) });
  }
  if (rows.length) rows.push({ ...base, key: `youtube:${id}:thumbnail`, url: `https://i.ytimg.com/vi/${id}/maxresdefault.jpg`, kind: 'image', format: 'jpg', duration: 0, thumbnail: `https://i.ytimg.com/vi/${id}/mqdefault.jpg` });
  return rows;
}

// ---------------------------------------------------------------------------------------------- YouTube Music search
const textOf = (runs) => (Array.isArray(runs) ? runs.map((run) => (run && typeof run.text === 'string' ? run.text : '')).join('') : '');
const secondsOf = (text) => String(text || '').trim().split(':').reduce((total, part) => total * 60 + Number(part), 0) || 0;

function songOf(renderer) {
  const columns = (renderer.flexColumns || []).map((column) => (((column && column.musicResponsiveListItemFlexColumnRenderer) || {}).text || {}).runs || []);
  const [titleRuns = [], detailRuns = []] = columns;
  const watch = titleRuns.map((run) => run && run.navigationEndpoint && run.navigationEndpoint.watchEndpoint).find(Boolean);
  const videoId = (renderer.playlistItemData && renderer.playlistItemData.videoId) || (watch && watch.videoId) || '';
  if (!/^[\w-]{11}$/.test(videoId)) return null;
  const parts = textOf(detailRuns).split(' • ').map((part) => part.trim());
  const artists = detailRuns.filter((run) => {
    const browse = run && run.navigationEndpoint && run.navigationEndpoint.browseEndpoint;
    const page = browse && browse.browseEndpointContextSupportedConfigs && browse.browseEndpointContextSupportedConfigs.browseEndpointContextMusicConfig;
    return page && page.pageType === 'MUSIC_PAGE_TYPE_ARTIST';
  }).map((run) => run.text);
  const length = [...parts].reverse().find((part) => /^\d+(:\d{2}){1,2}$/.test(part));
  return { videoId, title: textOf(titleRuns), artists: artists.length ? artists : parts[0] === 'Song' ? [parts[1] || ''] : [parts[0] || ''], duration: secondsOf(length) };
}

/** The songs in a YouTube Music search answer: [{ videoId, title, artists, duration }]. */
export function musicSearchResults(answer) {
  const results = [];
  const visit = (value) => {
    if (!value || typeof value !== 'object' || results.length >= 20) return;
    if (Array.isArray(value)) { value.forEach(visit); return; }
    if (value.musicResponsiveListItemRenderer) {
      const song = songOf(value.musicResponsiveListItemRenderer);
      if (song && !results.some((result) => result.videoId === song.videoId)) results.push(song);
      return;
    }
    Object.values(value).forEach(visit);
  };
  visit(answer);
  return results;
}

const normalize = (text) => String(text || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[([](?:feat|ft|with)\.?\s[^)\]]*[)\]]/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const wordsOf = (text) => new Set(normalize(text).split(' ').filter(Boolean));
const overlap = (wanted, found) => {
  const first = wordsOf(wanted), second = wordsOf(found);
  if (!first.size) return 0;
  let shared = 0;
  for (const word of first) if (second.has(word)) shared++;
  return shared / first.size;
};

/**
 * The search result that is this track ({ title, artists, duration }), or null: most of its title's words, one of its
 * artists, and a length at most 30 s apart (a live version or an extended mix isn't it).
 */
export function matchTrack(track, results) {
  let best = null, bestScore = 0;
  for (const result of results) {
    const titleScore = overlap(track.title, result.title);
    if (titleScore < 0.5) continue;
    const apart = track.duration && result.duration ? Math.abs(track.duration - result.duration) : -1;
    if (apart > MATCH_MAX_SECONDS_APART) continue;
    const artistScore = Math.max(0, ...(track.artists || []).map((artist) => overlap(artist, `${result.artists.join(' ')} ${result.title}`)));
    const score = titleScore * 2 + artistScore + (apart >= 0 ? Math.max(0, 1 - apart / 15) : 0.5);
    if (score > bestScore) { best = result; bestScore = score; }
  }
  return best;
}

/** A track ({ title, artists, duration }) found on YouTube Music: its video id, or ''. */
export async function findOnYoutubeMusic(track, { fetch: fetchImplementation }) {
  const query = `${(track.artists || []).join(' ')} ${track.title}`.trim();
  const answer = await innertube(fetchImplementation, 'music.youtube.com', 'search', MUSIC_CLIENT, MUSIC_CLIENT_NUMBER, { query, params: SONGS_FILTER });
  const match = matchTrack(track, musicSearchResults(answer));
  return match ? match.videoId : '';
}

// --------------------------------------------------------------------------------------------------------- playlists
const findAll = (value, name, found = [], limit = 400) => {
  if (!value || typeof value !== 'object' || found.length >= limit) return found;
  if (Array.isArray(value)) { for (const entry of value) findAll(entry, name, found, limit); return found; }
  for (const [key, entry] of Object.entries(value)) {
    if (key === name) found.push(entry); else findAll(entry, name, found, limit);
  }
  return found;
};

function playlistEntry(value) {
  if (!value || typeof value !== 'object') return null;
  if (value.contentType && value.contentType !== 'LOCKUP_CONTENT_TYPE_VIDEO') return null;
  const videoId = value.videoId || value.contentId || '';
  if (!/^[\w-]{11}$/.test(videoId)) return null;
  const title = (value.title && (value.title.simpleText || textOf(value.title.runs)))
    || ((value.metadata && value.metadata.lockupMetadataViewModel && value.metadata.lockupMetadataViewModel.title) || {}).content || '';
  const length = value.lengthSeconds ? Number(value.lengthSeconds) : secondsOf(findAll(value.contentImage, 'thumbnailBadgeViewModel', [], 5).map((badge) => badge && badge.text).find((badge) => /^\d+(:\d{2}){1,2}$/.test(badge || '')));
  return { videoId, title: String(title).slice(0, 200), duration: length || 0 };
}

/** A playlist's videos (at most PLAYLIST_MAX): { title, entries: [{ videoId, title, duration }] }; mixes ("RD…") aren't read. */
export async function youtubePlaylist(listId, { fetch: fetchImplementation }) {
  if (!/^[\w-]{10,64}$/.test(listId) || listId.startsWith('RD')) return { title: '', entries: [] };
  const entries = [];
  let answer = await innertube(fetchImplementation, 'www.youtube.com', 'browse', WEB_CLIENT, WEB_CLIENT_NUMBER, { browseId: `VL${listId}` });
  const title = (findAll(answer, 'pageHeaderViewModel', [], 1)[0] || {}).title;
  const name = String((title && (title.dynamicTextViewModel ? title.dynamicTextViewModel.text.content : title.content)) || '').slice(0, 200);
  for (let page = 0; page < PLAYLIST_PAGES && answer; page++) {
    for (const value of [...findAll(answer, 'lockupViewModel'), ...findAll(answer, 'playlistVideoRenderer')]) {
      const entry = playlistEntry(value);
      if (entry && !entries.some((known) => known.videoId === entry.videoId)) entries.push(entry);
    }
    const token = (findAll(answer, 'continuationCommand', [], 1)[0] || {}).token;
    answer = token && entries.length < PLAYLIST_MAX ? await innertube(fetchImplementation, 'www.youtube.com', 'browse', WEB_CLIENT, WEB_CLIENT_NUMBER, { continuation: token }).catch(() => null) : null;
  }
  return { title: name, entries: entries.slice(0, PLAYLIST_MAX) };
}
