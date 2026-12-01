// Songs, albums and playlists on music sites, for the media downloader (utils/media-downloads.js):
//   - SoundCloud and Bandcamp serve their sound as plain files: each track is a row with its address (SoundCloud's read
//     the way yt-dlp reads them, with the id of its own web client);
//   - Spotify, Deezer, Apple Music, Qobuz and Yandex Music encrypt theirs: each track is a row with the site's title,
//     artists, album, length and cover (`match`), found on YouTube Music when it is downloaded (resolveMatch);
//   - so is whatever a page says it is playing (navigator.mediaSession).
// `fetch` / `pageFetch` are passed in (the background's; the tests give fake ones). No chrome.*.
import { findOnYoutubeMusic, youtubePlayer, youtubeMedia } from './youtube.js';

const MAX_TARGETS = 20;
const MAX_TRACKS = 100;
const CONCURRENT_REQUESTS = 4;
const MATCH_KILOBITS = 130;
const BANDCAMP_KILOBITS = 128;
const SOUNDCLOUD_API = 'https://api-v2.soundcloud.com/';
const SOUNDCLOUD_IDS_PER_REQUEST = 50;
const SOUNDCLOUD_SCRIPTS_TRIED = 12;
const SOUNDCLOUD_CODEC = { mp3: { label: 'MP3', kilobits: 128, format: 'mp3' }, aac: { label: 'AAC', kilobits: 160, format: 'm4a' }, opus: { label: 'Opus', kilobits: 64, format: 'opus' } };
// Pages of soundcloud.com that are no one's tracks; and a user's pages that aren't their tracks.
const SOUNDCLOUD_NOT_USERS = new Set(['discover', 'stream', 'search', 'you', 'upload', 'settings', 'messages', 'notifications', 'charts', 'pages', 'terms-of-use', 'jobs', 'imprint', 'mobile', 'people', 'feed', 'stations', 'tags', 'popular', 'signin', 'logout', 'connect', 'premium', 'pro', 'artists', 'creators', 'getstarted', 'playlists', 'tracks']);
const SOUNDCLOUD_NOT_TRACKS = new Set(['sets', 'albums', 'likes', 'reposts', 'followers', 'following', 'comments', 'popular-tracks', 'spotlight', 'recommended', 'stations', 'insights']);
const ORIGINAL_FORMATS = { 'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav', 'audio/flac': 'flac', 'audio/x-flac': 'flac', 'audio/aiff': 'aiff', 'audio/x-aiff': 'aiff', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'aac', 'audio/ogg': 'ogg', 'audio/opus': 'opus' };
const YANDEX_API = 'https://api.music.yandex.net/';
const SOUND_CONTAINERS = { m4a: 'm4a', mp4: 'm4a', aac: 'm4a', webm: 'weba', weba: 'weba', opus: 'weba' };
// Sites whose sound is listed by its own rows: what they play is no track to look for.
const NOT_NOW_PLAYING = /(^|\.)(youtube\.com|youtube-nocookie\.com|soundcloud\.com|bandcamp\.com)$/;

/**
 * Runs IN THE WEB PAGE (every frame): what the page itself knows. Self-contained (serialised), never throws.
 *   { provider: 'soundcloud', clientId, scripts, oauthToken? }: on soundcloud.com, its web client's id and script addresses
 *     (to find the id again) and the signed-in user's token (only for the original file);
 *   { provider: 'bandcamp', tralbum, album } on a Bandcamp album or track page (any domain), or { provider: 'bandcamp',
 *     player } in Bandcamp's embedded player: their track lists, as Bandcamp writes them, trimmed;
 *   { provider: 'nowplaying', title, artist, album, artwork, duration } while the page plays something it names.
 */
export function pageHints() {
  const hints = [];
  const pick = (object, keys) => {
    const picked = {};
    for (const key of keys) if (object && object[key] !== undefined && object[key] !== null) picked[key] = object[key];
    return picked;
  };
  const parse = (selector, attribute) => {
    try {
      const element = document.querySelector(selector);
      return element ? JSON.parse(element.getAttribute(attribute)) : null;
    } catch { return null; }
  };
  try {
    const hydration = window.__sc_hydration;
    if (/(^|\.)soundcloud\.com$/.test(location.hostname) && Array.isArray(hydration)) {
      const client = hydration.find((entry) => entry && entry.hydratable === 'apiClient');
      const clientId = client && client.data && /^[0-9a-zA-Z]{32}$/.test(client.data.id) ? client.data.id : '';
      const scripts = Array.from(document.scripts, (script) => script.src).filter((source) => /^https:\/\/[\w.-]+\.sndcdn\.com\/assets\/[\w.-]+\.js$/.test(source)).slice(0, 20);
      const oauthToken = (/(?:^|;\s*)oauth_token=([^;]+)/.exec(document.cookie) || [])[1] || '';
      hints.push({ provider: 'soundcloud', clientId, scripts, ...(oauthToken ? { oauthToken } : {}) });
    }
  } catch {}
  try {
    const tralbum = parse('[data-tralbum]', 'data-tralbum');
    if (tralbum && Array.isArray(tralbum.trackinfo)) {
      const embed = parse('[data-embed]', 'data-embed') || {};
      hints.push({
        provider: 'bandcamp',
        tralbum: {
          ...pick(tralbum, ['id', 'item_type', 'artist', 'art_id', 'album_release_date', 'url']),
          current: pick(tralbum.current, ['title', 'release_date', 'publish_date']),
          trackinfo: tralbum.trackinfo.slice(0, 100).map((track) => pick(track, ['id', 'track_id', 'title', 'artist', 'duration', 'file', 'track_num'])),
        },
        album: typeof embed.album_title === 'string' ? embed.album_title : '',
      });
    }
    const player = parse('script[data-player-data]', 'data-player-data');
    if (player && Array.isArray(player.tracks)) {
      hints.push({
        provider: 'bandcamp',
        player: { ...pick(player, ['album_id', 'album_title', 'album_art_id', 'artist', 'publish_date']), tracks: player.tracks.slice(0, 100).map((track) => pick(track, ['id', 'title', 'artist', 'duration', 'tracknum', 'file', 'art_id'])) },
      });
    }
  } catch {}
  try {
    const session = navigator.mediaSession;
    const metadata = session && session.metadata;
    const media = Array.from(document.querySelectorAll('audio, video'));
    const playing = (session && session.playbackState === 'playing') || media.some((element) => !element.paused && !element.ended);
    if (metadata && metadata.title && playing) {
      const sizeOf = (image) => Math.max(0, ...String(image.sizes || '').split(/\s+/).map((size) => Number(size.split('x')[0]) || 0));
      const artwork = Array.from(metadata.artwork || []).filter((image) => /^https?:\/\//.test(image.src)).sort((first, second) => sizeOf(second) - sizeOf(first))[0];
      const element = media.find((candidate) => !candidate.paused && Number.isFinite(candidate.duration) && candidate.duration < 3 * 3600);
      hints.push({
        provider: 'nowplaying', title: String(metadata.title).slice(0, 300), artist: String(metadata.artist || '').slice(0, 300), album: String(metadata.album || '').slice(0, 300),
        artwork: artwork ? artwork.src.slice(0, 2000) : '', duration: element ? Math.round(element.duration) : 0,
      });
    }
  } catch {}
  return hints;
}

// ------------------------------------------------------------------------------------------------- targets
function soundcloudTarget(url) {
  const host = url.hostname.replace(/^(www|m)\./, '');
  if (host === 'soundcloud.com') {
    const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    if (!parts.length || SOUNDCLOUD_NOT_USERS.has(parts[0])) return null;
    const user = parts.length === 1 || (parts.length === 2 && parts[1] === 'tracks');
    const set = parts[1] === 'sets' && parts[2];
    if (!user && !set && (parts.length > 3 || SOUNDCLOUD_NOT_TRACKS.has(parts[1]))) return null;
    const path = (user ? [parts[0]] : parts.slice(0, set ? 4 : 3)).join('/');
    return { provider: 'soundcloud', id: path, api: `${SOUNDCLOUD_API}resolve?url=${encodeURIComponent(`https://soundcloud.com/${path}`)}` };
  }
  if (/^(w|p|player)\.soundcloud\.com$/.test(host) && url.pathname.startsWith('/player')) {
    let inner;
    try { inner = new URL(url.searchParams.get('url') || ''); } catch { return null; }
    const found = /^\/(tracks|playlists|users)\/(?:soundcloud:\w+:)?(\d+)/.exec(decodeURIComponent(inner.pathname));
    if (!/(^|\.)soundcloud\.com$/.test(inner.hostname) || !found) return null;
    const token = inner.searchParams.get('secret_token') || url.searchParams.get('secret_token') || '';
    const api = new URL(`${SOUNDCLOUD_API}${found[1]}/${found[2]}${found[1] === 'users' ? '/tracks' : ''}`);
    if (token) api.searchParams.set('secret_token', token);
    if (found[1] === 'users') api.searchParams.set('limit', String(MAX_TRACKS));
    return { provider: 'soundcloud', id: `${found[1]}:${found[2]}`, api: api.href };
  }
  return null;
}

function bandcampTarget(url) {
  if (url.hostname === 'bandcamp.com' && url.pathname.startsWith('/EmbeddedPlayer')) {
    const found = /\/album=(\d+)/.exec(url.pathname) || /\/track=(\d+)/.exec(url.pathname);
    return found ? { provider: 'bandcamp', id: `${found[0].includes('album') ? 'album' : 'track'}-${found[1]}`, url: url.href, frameUrl: url.href } : null;
  }
  if (/^[\w-]+\.bandcamp\.com$/.test(url.hostname) && /^\/(track|album)\/[^/]+\/?$/.test(url.pathname)) {
    return { provider: 'bandcamp', id: `${url.hostname}${url.pathname.replace(/\/$/, '')}`, url: `${url.origin}${url.pathname}` };
  }
  return null;
}

function matchTarget(url) {
  const host = url.hostname.replace(/^www\./, '');
  const path = url.pathname;
  let found;
  if (host === 'open.spotify.com' && (found = /^(?:\/intl-[\w-]+)?(?:\/embed)?\/(track|album|playlist|artist)\/([0-9A-Za-z]{22})/.exec(path))) {
    return { provider: 'spotify', id: `${found[1]}:${found[2]}`, type: found[1], spotifyId: found[2] };
  }
  if (host === 'embed.spotify.com' && (found = /^spotify:(track|album|playlist|artist):([0-9A-Za-z]{22})$/.exec(url.searchParams.get('uri') || ''))) {
    return { provider: 'spotify', id: `${found[1]}:${found[2]}`, type: found[1], spotifyId: found[2] };
  }
  if ((host === 'deezer.com' && (found = /^(?:\/[a-z]{2}(?:-[a-z]{2})?)?\/(track|album|playlist)\/(\d+)/.exec(path)))
    || (host === 'widget.deezer.com' && (found = /^\/widget\/\w+\/(track|album|playlist)\/(\d+)/.exec(path)))) {
    return { provider: 'deezer', id: `${found[1]}:${found[2]}`, type: found[1], deezerId: found[2] };
  }
  if (/^music\.yandex\.(ru|com|by|kz|uz)$/.test(host)) {
    const route = path.startsWith('/iframe') ? url.hash.replace(/^#\/?/, '/') : path;
    if ((found = /^\/album\/(\d+)\/track\/(\d+)/.exec(route)) || (found = /^\/track\/(\d+)(?:\/(\d+))?/.exec(route))) {
      const track = route.startsWith('/album') ? found[2] : found[1];
      return { provider: 'yandex-music', id: `track:${track}`, type: 'track', path: `tracks/${track}` };
    }
    if ((found = /^\/album\/(\d+)/.exec(route))) return { provider: 'yandex-music', id: `album:${found[1]}`, type: 'album', path: `albums/${found[1]}/with-tracks` };
    if ((found = /^\/users\/([\w.-]+)\/playlists\/(\d+)/.exec(route))) {
      return { provider: 'yandex-music', id: `playlist:${found[1]}:${found[2]}`, type: 'playlist', path: `users/${found[1]}/playlists/${found[2]}` };
    }
    return null;
  }
  if (/^(embed\.)?music\.apple\.com$/.test(host) && (found = /^\/([a-z]{2})\/(album|song|playlist)\/(?:([^/]+)\/)?(\d+|pl\.[\w-]+)\/?$/.exec(path))) {
    const song = url.searchParams.get('i') || '';
    const type = found[2] === 'album' && /^\d+$/.test(song) ? 'song-in-album' : found[2];
    return {
      provider: 'apple-music', id: `${found[2]}:${found[4]}${type === 'song-in-album' ? `:${song}` : ''}`, type,
      url: `https://music.apple.com/${found[1]}/${found[2]}/${found[3] || '-'}/${found[4]}`, ...(type === 'song-in-album' ? { trackId: song } : {}),
    };
  }
  if (host === 'qobuz.com' && (found = /^\/([a-z]{2}-[a-z]{2})\/album\/([^/]+)\/(\w+)\/?$/.exec(path))) {
    return { provider: 'qobuz', id: `album:${found[3]}`, url: `https://www.qobuz.com/${found[1]}/album/${found[2]}/${found[3]}` };
  }
  if (/^(open|play)\.qobuz\.com$/.test(host) && (found = /^\/album\/(\w+)\/?$/.exec(path))) {
    return { provider: 'qobuz', id: `album:${found[1]}`, url: `https://www.qobuz.com/us-en/album/-/${found[1]}` };
  }
  return null;
}

function urlTarget(address) {
  let url;
  try { url = new URL(address); } catch { return null; }
  if (!/^https?:$/.test(url.protocol)) return null;
  return soundcloudTarget(url) || bandcampTarget(url) || matchTarget(url);
}

function hashOf(text) {
  let hash = 2166136261;
  for (const character of text) hash = Math.imul(hash ^ character.codePointAt(0), 16777619) >>> 0;
  return hash.toString(36);
}

function hostOf(address) {
  try { return new URL(address).hostname; } catch { return ''; }
}

/** What to resolve on this page: its address and its frames' (embeds), Bandcamp's data and what the page plays. */
export function targetsOf({ pageUrl, frameUrls = [], hints = [] }) {
  const targets = new Map();
  const add = (target) => {
    const key = target && `${target.provider}:${target.id}`;
    if (key && targets.size < MAX_TARGETS && !targets.has(key)) targets.set(key, target);
  };
  const valid = hints.filter((hint) => hint && typeof hint === 'object');
  const bandcampFrames = new Set();
  for (const hint of valid.filter((entry) => entry.provider === 'bandcamp')) {
    const frameUrl = hint.frameUrl || pageUrl;
    bandcampFrames.add(frameUrl);
    if (hint.tralbum && Array.isArray(hint.tralbum.trackinfo)) {
      add({ provider: 'bandcamp', id: `${hint.tralbum.item_type === 'track' ? 'track' : 'album'}-${hint.tralbum.id}`, tralbum: hint.tralbum, album: String(hint.album || '') });
    } else if (hint.player && Array.isArray(hint.player.tracks)) {
      const fromUrl = urlTarget(frameUrl);
      add({ provider: 'bandcamp', id: fromUrl && fromUrl.provider === 'bandcamp' ? fromUrl.id : `album-${hint.player.album_id}`, player: hint.player });
    }
  }
  const soundcloud = valid.find((hint) => hint.provider === 'soundcloud') || {};
  const soundcloudExtras = {
    ...(soundcloud.clientId ? { clientId: soundcloud.clientId } : {}),
    ...(Array.isArray(soundcloud.scripts) && soundcloud.scripts.length ? { scripts: soundcloud.scripts } : {}),
    ...(soundcloud.oauthToken ? { oauthToken: soundcloud.oauthToken } : {}),
  };
  for (const address of [pageUrl, ...frameUrls]) {
    const target = urlTarget(address);
    if (!target || (target.provider === 'bandcamp' && bandcampFrames.has(address))) continue;
    add(target.provider === 'soundcloud' ? { ...target, ...soundcloudExtras } : target);
  }
  for (const hint of valid.filter((entry) => entry.provider === 'nowplaying' && entry.title)) {
    if (NOT_NOW_PLAYING.test(hostOf(hint.frameUrl || pageUrl)) || bandcampFrames.has(hint.frameUrl || pageUrl)) continue;
    const artist = String(hint.artist || ''), title = String(hint.title);
    add({ provider: 'nowplaying', id: hashOf(`${artist}\n${title}`), title, artist, album: String(hint.album || ''), artwork: String(hint.artwork || ''), duration: Number(hint.duration) || 0 });
  }
  return [...targets.values()];
}

// ------------------------------------------------------------------------------------------------- shared
const ENTITIES = { quot: '"', apos: "'", amp: '&', lt: '<', gt: '>', nbsp: '\u00a0' };
const decodeEntities = (text) => String(text).replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (whole, name) => {
  if (name[0] !== '#') return ENTITIES[name.toLowerCase()] || whole;
  const code = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
});
const dateOf = (text) => {
  const written = /^\d{4}-\d{2}-\d{2}/.exec(String(text || '')); // (as the site writes it: no day lost to time zones)
  if (written) return written[0];
  const time = Date.parse(String(text || ''));
  return Number.isNaN(time) ? '' : new Date(time).toISOString().slice(0, 10);
};
const isoSeconds = (text) => {
  const found = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/.exec(String(text || ''));
  return found ? (Number(found[1]) || 0) * 3600 + (Number(found[2]) || 0) * 60 + Math.round(Number(found[3]) || 0) : 0;
};
const clockSeconds = (text) => String(text || '').split(':').reduce((total, part) => total * 60 + (Number(part) || 0), 0);
const named = (artist, name) => (artist && !name.toLowerCase().includes(artist.toLowerCase()) ? `${artist} - ${name}` : name);
const absolute = (address) => (typeof address === 'string' && address.startsWith('//') ? `https:${address}` : String(address || ''));

function tagsOf({ title, artist, album, date, cover }) {
  const tags = {};
  for (const [key, value] of Object.entries({ title, artist, album, date, cover })) if (value) tags[key] = String(value);
  return tags;
}

async function fetchText(fetchImplementation, url, init = {}) {
  const response = await fetchImplementation(url, { credentials: 'omit', ...init });
  return response.ok ? response.text() : '';
}
async function fetchJson(fetchImplementation, url, init = {}) {
  const response = await fetchImplementation(url, { credentials: 'omit', ...init });
  return response.ok ? response.json() : null;
}

/** A page's HTML: from inside the tab (its cookies, its challenge passed) when it can, else with the user's cookies. */
async function pageText(url, { fetch: fetchImplementation, pageFetch, frameUrl }) {
  if (pageFetch) {
    const answer = await pageFetch(url, frameUrl ? { frameUrl } : {}).catch(() => null);
    if (answer && answer.ok && answer.text) return answer.text;
  }
  return fetchText(fetchImplementation, url, { credentials: 'include' });
}

async function mapLimited(values, limit, transform) {
  const results = new Array(values.length);
  let next = 0;
  const work = async () => {
    while (next < values.length) {
      const i = next++;
      results[i] = await transform(values[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, values.length) }, work));
  return results;
}

/** A track found on YouTube Music when it is downloaded: its row, named "Artist - Title", its size guessed. */
function matchItem(provider, trackId, { title, artists = [], album = '', duration = 0, cover = '', date = '' }) {
  const names = artists.map((artist) => String(artist || '').trim()).filter(Boolean);
  const artist = names.join(', ');
  const seconds = Math.round(Number(duration) || 0);
  return {
    key: `match:${provider}:${trackId}`, provider, kind: 'audio', format: 'm4a', title: artist ? `${artist} - ${title}` : String(title),
    ...(cover ? { thumbnail: cover } : {}), duration: seconds, ...(seconds ? { size: Math.round((seconds * MATCH_KILOBITS * 1000) / 8), estimated: true } : {}),
    quality: 'AAC', codec: 'aac', tags: tagsOf({ title, artist, album, date, cover }), match: { title: String(title), artists: names, album: String(album || ''), duration: seconds },
    sources: ['site'],
  };
}

// ------------------------------------------------------------------------------------------------- SoundCloud
let soundcloudClient = '';
/** For the tests: the web client's id forgotten. */
export function forgetSoundcloudClient() { soundcloudClient = ''; }

/** The id of SoundCloud's web client, from its scripts (the page's, else soundcloud.com's), as yt-dlp finds it. */
async function discoverSoundcloudClient(fetchImplementation, scripts = []) {
  let sources = scripts;
  if (!sources.length) {
    const html = await fetchText(fetchImplementation, 'https://soundcloud.com/').catch(() => '');
    sources = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map((found) => found[1]);
  }
  for (const source of sources.filter((address) => /^https:\/\/[\w.-]+\.sndcdn\.com\//.test(address)).reverse().slice(0, SOUNDCLOUD_SCRIPTS_TRIED)) {
    const script = await fetchText(fetchImplementation, source).catch(() => '');
    const found = /client_id\s*:\s*"([0-9a-zA-Z]{32})"/.exec(script);
    if (found) return found[1];
  }
  return '';
}

/** Calls SoundCloud's API with the client id; refused (401/403), finds the id again, once. */
async function soundcloudCaller(target, fetchImplementation) {
  if (!soundcloudClient) soundcloudClient = target.clientId || await discoverSoundcloudClient(fetchImplementation, target.scripts);
  let rediscovered = false;
  return async function call(url, query = {}) {
    for (;;) {
      if (!soundcloudClient) return null;
      const address = new URL(url);
      for (const [key, value] of Object.entries(query)) address.searchParams.set(key, value);
      address.searchParams.set('client_id', soundcloudClient);
      const response = await fetchImplementation(address.href, { credentials: 'omit' });
      if ((response.status === 401 || response.status === 403) && !rediscovered) {
        rediscovered = true;
        soundcloudClient = await discoverSoundcloudClient(fetchImplementation, target.scripts);
        continue;
      }
      return response.ok ? response.json() : null;
    }
  };
}

function soundcloudBase(track, list) {
  const name = String(track.title || '');
  const publisher = track.publisher_metadata || {};
  const artist = String(publisher.artist || (track.user && track.user.username) || '');
  const artwork = String(track.artwork_url || (track.user && track.user.avatar_url) || (list && list.artwork_url) || '');
  const cover = artwork.replace(/-large(?=\.\w+$)/, '-t500x500');
  const albumOfList = list && (list.is_album || /^(album|ep|single|compilation)$/.test(list.set_type || '')) ? list.title : '';
  const duration = Math.round((Number(track.duration) || 0) / 1000);
  return {
    provider: 'soundcloud', kind: 'audio', title: named(artist, name), ...(cover ? { thumbnail: artwork.replace(/-large(?=\.\w+$)/, '-t300x300') } : {}), duration,
    tags: tagsOf({ title: name, artist, album: publisher.album_title || albumOfList, date: dateOf(track.release_date || track.display_date || track.created_at), cover }),
    sources: ['site'],
  };
}

/** A track's sound as rows (the best one only for a list's tracks): { rows, encrypted }. */
async function soundcloudRows(track, call, { list = null, best = false } = {}) {
  const candidates = [];
  let encrypted = false;
  for (const transcoding of (track.media && track.media.transcodings) || []) {
    if (!transcoding || typeof transcoding.url !== 'string' || !/^https:\/\//.test(transcoding.url) || !transcoding.preset) continue;
    const protocol = String((transcoding.format && transcoding.format.protocol) || 'progressive');
    if (/^(ctr|cbc)-/.test(protocol)) { encrypted = true; continue; }
    const [presetBase] = transcoding.preset.split('_');
    if (presetBase === 'abr' || transcoding.snipped || transcoding.url.includes('/preview/')) continue; // (yt-dlp: "abr" is broken)
    const mime = String((transcoding.format && transcoding.format.mime_type) || '');
    const codec = /opus/.test(mime) || presetBase === 'opus' ? 'opus' : /mpeg/.test(mime) || presetBase === 'mp3' ? 'mp3' : 'aac';
    const kilobits = Number((/(\d+)k$/.exec(transcoding.preset) || [])[1]) || (transcoding.quality === 'hq' && codec === 'aac' ? 256 : SOUNDCLOUD_CODEC[codec].kilobits);
    candidates.push({ transcoding, protocol, codec, kilobits, progressive: protocol === 'progressive' });
  }
  candidates.sort((first, second) => second.kilobits - first.kilobits || second.progressive - first.progressive);
  const base = soundcloudBase(track, list);
  const labels = new Set();
  const rows = [];
  for (const candidate of candidates) {
    const label = `${SOUNDCLOUD_CODEC[candidate.codec].label} ${candidate.kilobits} kbps`;
    if (labels.has(label)) continue;
    const answer = await call(candidate.transcoding.url, track.secret_token ? { secret_token: track.secret_token } : {}).catch(() => null);
    const url = answer && typeof answer.url === 'string' && /^https:\/\//.test(answer.url) ? answer.url : '';
    if (!url || /\/(preview|playlist)\/0\/30\//.test(url)) continue;
    labels.add(label);
    rows.push({
      ...base, key: `soundcloud:${track.id}:${candidate.protocol}_${candidate.transcoding.preset}`, url,
      format: candidate.progressive ? SOUNDCLOUD_CODEC[candidate.codec].format : 'hls', ...(base.duration ? { size: Math.round((base.duration * candidate.kilobits * 1000) / 8), estimated: true } : {}),
      bitrate: candidate.kilobits, quality: label, codec: candidate.codec,
    });
    if (best) break;
  }
  return { rows, encrypted };
}

/** The file the artist uploaded, when they let it be downloaded: only for a signed-in user (else 401, no row). */
async function soundcloudOriginal(track, target, fetchImplementation) {
  if (!track.downloadable || !track.has_downloads_left || !soundcloudClient) return null;
  const address = new URL(`${SOUNDCLOUD_API}tracks/${track.id}/download`);
  address.searchParams.set('client_id', soundcloudClient);
  if (track.secret_token) address.searchParams.set('secret_token', track.secret_token);
  const response = await fetchImplementation(address.href, { credentials: 'include', ...(target.oauthToken ? { headers: { Authorization: `OAuth ${target.oauthToken}` } } : {}) });
  const answer = response.ok ? await response.json() : null;
  const url = answer && typeof answer.redirectUri === 'string' && /^https:\/\//.test(answer.redirectUri) ? answer.redirectUri : '';
  if (!url) return null;
  const head = await fetchImplementation(url, { method: 'HEAD', credentials: 'omit' });
  if (!head.ok) return null;
  const type = String(head.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  const format = ORIGINAL_FORMATS[type] || (/\.(\w{2,4})$/.exec(new URL(url).pathname) || [])[1] || 'mp3';
  const size = Number(head.headers.get('content-length')) || 0;
  return { ...soundcloudBase(track, null), key: `soundcloud:${track.id}:original`, url, format, ...(size ? { size } : {}), quality: 'Original' };
}

async function resolveSoundcloud(target, { fetch: fetchImplementation }) {
  const call = await soundcloudCaller(target, fetchImplementation);
  let answer = await call(target.api);
  if (answer && answer.kind === 'user') answer = await call(`${SOUNDCLOUD_API}users/${answer.id}/tracks`, { limit: String(MAX_TRACKS) });
  if (!answer) return { items: [] };
  if (answer.kind === 'track') {
    const { rows, encrypted } = await soundcloudRows(answer, call);
    const original = await soundcloudOriginal(answer, target, fetchImplementation).catch(() => null);
    const items = original ? [original, ...rows] : rows;
    return items.length || !encrypted ? { items } : { items: [], protected: true };
  }
  const list = /playlist$/.test(answer.kind || '') ? answer : null;
  const tracks = ((list ? list.tracks : answer.collection) || []).filter((track) => track && track.id).slice(0, MAX_TRACKS);
  const missing = tracks.filter((track) => !track.media).map((track) => track.id);
  const filled = new Map();
  for (let i = 0; i < missing.length; i += SOUNDCLOUD_IDS_PER_REQUEST) {
    const query = { ids: missing.slice(i, i + SOUNDCLOUD_IDS_PER_REQUEST).join(',') };
    if (list) Object.assign(query, { playlistId: String(list.id), ...(list.secret_token ? { playlistSecretToken: list.secret_token } : {}) });
    const found = await call(`${SOUNDCLOUD_API}tracks`, query).catch(() => null);
    for (const track of Array.isArray(found) ? found : []) if (track && track.id) filled.set(track.id, track);
  }
  const complete = tracks.map((track) => (track.media ? track : filled.get(track.id))).filter(Boolean);
  const results = await mapLimited(complete, CONCURRENT_REQUESTS, (track) => soundcloudRows(track, call, { list, best: true }).catch(() => ({ rows: [], encrypted: false })));
  const items = results.flatMap((result) => result.rows);
  return items.length || !results.some((result) => result.encrypted) ? { items } : { items: [], protected: true };
}

// ------------------------------------------------------------------------------------------------- Bandcamp
/** Bandcamp's data in a page's HTML: { tralbum, album } (album or track page) or { player } (embedded player), or null. */
function bandcampData(html) {
  const attribute = (name) => {
    const found = new RegExp(`${name}=(["'])(\\{.+?\\})\\1`, 's').exec(html);
    try { return found ? JSON.parse(decodeEntities(found[2])) : null; } catch { return null; }
  };
  const tralbum = attribute('data-tralbum');
  if (tralbum && Array.isArray(tralbum.trackinfo)) return { tralbum, album: (attribute('data-embed') || {}).album_title || '' };
  const player = attribute('data-player-data');
  return player && Array.isArray(player.tracks) ? { player } : null;
}

function bandcampItems({ tralbum, album, player }) {
  const artist = String((tralbum || player).artist || '');
  const albumTitle = tralbum ? (tralbum.item_type === 'album' ? (tralbum.current && tralbum.current.title) || '' : album || '') : player.album_title || '';
  const date = dateOf(tralbum ? tralbum.album_release_date || (tralbum.current && (tralbum.current.release_date || tralbum.current.publish_date)) : player.publish_date);
  const albumArt = tralbum ? tralbum.art_id : player.album_art_id;
  const tracks = tralbum
    ? tralbum.trackinfo.map((track) => ({ id: track.track_id || track.id, title: track.title, artist: track.artist, duration: track.duration, file: track.file }))
    : player.tracks.map((track) => ({ id: track.id, title: track.title, artist: track.artist, duration: track.duration, file: track.file, art: track.art_id }));
  const items = [];
  for (const track of tracks.slice(0, MAX_TRACKS)) {
    const url = absolute(track.file && track.file['mp3-128']);
    if (!/^https:\/\//.test(url) || !track.id) continue;
    const name = String(track.title || '');
    const trackArtist = String(track.artist || artist);
    const art = track.art || albumArt;
    const cover = art ? `https://f4.bcbits.com/img/a${art}_10.jpg` : '';
    const duration = Math.round(Number(track.duration) || 0);
    items.push({
      key: `bandcamp:${track.id}:mp3-128`, provider: 'bandcamp', kind: 'audio', url, format: 'mp3', title: named(trackArtist, name), ...(art ? { thumbnail: `https://f4.bcbits.com/img/a${art}_7.jpg` } : {}),
      duration, ...(duration ? { size: Math.round((duration * BANDCAMP_KILOBITS * 1000) / 8), estimated: true } : {}), bitrate: BANDCAMP_KILOBITS, quality: `MP3 ${BANDCAMP_KILOBITS} kbps`, codec: 'mp3',
      tags: tagsOf({ title: name, artist: trackArtist, album: albumTitle, date, cover }), sources: ['site'],
    });
  }
  return items;
}

async function resolveBandcamp(target, context) {
  const data = target.tralbum ? { tralbum: target.tralbum, album: target.album } : target.player ? { player: target.player } : bandcampData(await pageText(target.url, { ...context, frameUrl: target.frameUrl }));
  return { items: data ? bandcampItems(data) : [] };
}

// ------------------------------------------------------------------------------------------------- Spotify
const largestImage = (images) => ((Array.isArray(images) ? images : []).filter((image) => image && /^https:\/\//.test(image.url))
  .sort((first, second) => (second.maxWidth || second.width || 0) - (first.maxWidth || first.width || 0))[0] || {}).url || '';
const spotifyId = (uri) => String(uri || '').split(':').pop();

/** The embed page's entity (no sign-in needed): a track, or an album, playlist or artist with its track list (≤ 50). */
async function resolveSpotify(target, { fetch: fetchImplementation }) {
  const html = await fetchText(fetchImplementation, `https://open.spotify.com/embed/${target.type}/${target.spotifyId}`);
  const found = /<script id="__NEXT_DATA__"[^>]*>(.+?)<\/script>/s.exec(html);
  const entity = found && JSON.parse(found[1]).props.pageProps.state.data.entity;
  if (!entity) return { items: [] };
  const cover = largestImage((entity.visualIdentity && entity.visualIdentity.image) || (entity.coverArt && entity.coverArt.sources));
  const date = dateOf(entity.releaseDate && entity.releaseDate.isoString);
  if (target.type === 'track') {
    const artists = (entity.artists || []).map((artist) => artist.name);
    return { items: [matchItem('spotify', entity.id || target.spotifyId, { title: entity.name || entity.title, artists, duration: (entity.duration || 0) / 1000, cover, date })] };
  }
  const album = target.type === 'album';
  return {
    items: (entity.trackList || []).filter((track) => track && track.title && /^spotify:track:/.test(track.uri || '')).slice(0, MAX_TRACKS).map((track) => matchItem('spotify', spotifyId(track.uri), {
      title: track.title, artists: String(track.subtitle || '').split(/,\s*/), duration: (track.duration || 0) / 1000,
      ...(album ? { album: entity.name, cover, date } : {}),
    })),
  };
}

// ------------------------------------------------------------------------------------------------- Deezer
function deezerItem(track, album = null) {
  const artists = Array.isArray(track.contributors) && track.contributors.length ? track.contributors.map((artist) => artist.name) : [track.artist && track.artist.name];
  const from = album || track.album || {};
  return matchItem('deezer', track.id, {
    title: track.title_short || track.title, artists, album: from.title, duration: track.duration, cover: from.cover_xl || from.cover_big || '',
    date: track.release_date || from.release_date || '',
  });
}

/** Deezer's public API (no sign-in, any origin). */
async function resolveDeezer(target, { fetch: fetchImplementation }) {
  const answer = await fetchJson(fetchImplementation, `https://api.deezer.com/${target.type}/${target.deezerId}`);
  if (!answer || answer.error || !answer.id) return { items: [] };
  if (target.type === 'track') return { items: [deezerItem(answer)] };
  const tracks = ((answer.tracks && answer.tracks.data) || []).filter((track) => track && track.id && track.title).slice(0, MAX_TRACKS);
  return { items: tracks.map((track) => deezerItem(track, target.type === 'album' ? answer : null)) };
}

// ------------------------------------------------------------------------------------------------- Yandex Music
function yandexItem(track) {
  const album = (track.albums && track.albums[0]) || {};
  const coverUri = track.coverUri || album.coverUri || '';
  return matchItem('yandex-music', track.id, {
    title: track.version ? `${track.title} (${track.version})` : track.title, artists: (track.artists || []).map((artist) => artist.name), album: album.title,
    duration: (Number(track.durationMs) || 0) / 1000, cover: coverUri ? `https://${coverUri.replace('%%', '400x400')}` : '', date: dateOf(album.releaseDate) || (album.year ? String(album.year) : ''),
  });
}

/** Yandex Music's API (no sign-in; it answers 451 outside the countries it serves): from the background, else the page. */
async function resolveYandexMusic(target, { fetch: fetchImplementation, pageFetch }) {
  let answer = await fetchJson(fetchImplementation, YANDEX_API + target.path).catch(() => null);
  if (!answer && pageFetch) {
    const page = await pageFetch(YANDEX_API + target.path, {}).catch(() => null);
    if (page && page.ok) answer = JSON.parse(page.text);
  }
  const result = answer && answer.result;
  if (!result) return { items: [] };
  const tracks = target.type === 'track' ? [].concat(result) : target.type === 'album' ? [].concat(...(result.volumes || [])) : (result.tracks || []).map((entry) => entry && entry.track);
  return { items: tracks.filter((track) => track && track.id && track.title).slice(0, MAX_TRACKS).map(yandexItem) };
}

// ------------------------------------------------------------------------------------------------- Apple Music
const appleArtwork = (artwork) => {
  const template = artwork && artwork.dictionary && artwork.dictionary.url;
  return typeof template === 'string' ? template.replace('{w}', '600').replace('{h}', '600').replace('{f}', 'jpg') : '';
};

/** The page itself (no sign-in): a song's JSON-LD, an album's or playlist's track list from its serialized server data. */
async function resolveAppleMusic(target, { fetch: fetchImplementation }) {
  const html = await fetchText(fetchImplementation, target.url);
  const linkedFound = /<script[^>]*type="application\/ld\+json"[^>]*>(.*?)<\/script>/s.exec(html);
  const linked = linkedFound ? JSON.parse(linkedFound[1]) : {};
  if (target.type === 'song') {
    const song = linked.audio || {};
    if (!song.name) return { items: [] };
    const album = song.inAlbum || {};
    return { items: [matchItem('apple-music', target.id.split(':').pop(), {
      title: song.name, artists: (song.byArtist || album.byArtist || []).map((artist) => artist.name), album: album.name, duration: isoSeconds(song.duration),
      cover: String(song.image || linked.image || '').replace(/\/\d+x\d+bb\.\w+$/, '/600x600bb.jpg'), date: dateOf(song.datePublished || linked.datePublished),
    })] };
  }
  const serverFound = /<script[^>]*id="serialized-server-data"[^>]*>(.*?)<\/script>/s.exec(html);
  const sections = serverFound ? JSON.parse(serverFound[1]).data[0].data.sections || [] : [];
  const header = ((sections.find((section) => section.itemKind === 'containerDetailHeaderLockup') || {}).items || [])[0] || {};
  const lockups = (sections.find((section) => section.itemKind === 'trackLockup') || {}).items || [];
  const album = target.type !== 'playlist';
  const headerArtist = ((header.subtitleLinks || [])[0] || {}).title || '';
  const items = [];
  for (const track of lockups) {
    const id = track && track.contentDescriptor && track.contentDescriptor.identifiers && track.contentDescriptor.identifiers.storeAdamID;
    if (!id || !track.title || (target.trackId && String(id) !== target.trackId)) continue;
    const artists = track.artistName ? [track.artistName] : (track.subtitleLinks || []).map((link) => link.title);
    items.push(matchItem('apple-music', id, {
      title: track.title, artists: artists.length ? artists : [headerArtist], duration: (Number(track.duration) || 0) / 1000,
      album: album ? header.title : ((track.tertiaryLinks || [])[0] || {}).title || '', cover: appleArtwork(track.artwork) || (album ? appleArtwork(header.artwork) : ''),
      date: album ? dateOf(linked.datePublished) : '',
    }));
    if (items.length >= MAX_TRACKS) break;
  }
  return { items };
}

// ------------------------------------------------------------------------------------------------- Qobuz
/** The store's album page (no sign-in): one row per track it lists, read from each track's data attributes. */
async function resolveQobuz(target, { fetch: fetchImplementation }) {
  const html = await fetchText(fetchImplementation, target.url);
  const linked = [...html.matchAll(/<script[^>]*application\/ld\+json[^>]*>(.*?)<\/script>/gs)].map((found) => { try { return JSON.parse(found[1]); } catch { return {}; } });
  const albumData = linked.find((entry) => entry['@type'] === 'MusicAlbum') || {};
  const product = linked.find((entry) => entry['@type'] === 'Product') || {};
  const cover = decodeEntities((/<meta property="og:image" content="([^"]+)"/.exec(html) || [])[1] || '');
  const items = [];
  for (const block of html.split(/(?=<div class="track[^"]*" data-track=")/).slice(1, MAX_TRACKS + 1)) {
    const id = (/data-track="(\d+)"/.exec(block) || [])[1];
    let details = {};
    try { details = JSON.parse(decodeEntities((/data-track-v2="([^"]*)"/.exec(block) || [])[1] || '{}')); } catch {}
    if (!id || !details.item_name) continue;
    items.push(matchItem('qobuz', id, {
      title: details.item_name, artists: [details.item_brand || (product.brand && product.brand.name)], album: details.item_category || albumData.name,
      duration: clockSeconds((/track__item--duration">\s*([\d:]+)/.exec(block) || [])[1]), cover, date: dateOf(albumData.datePublished || product.releaseDate),
    }));
  }
  return { items };
}

// ------------------------------------------------------------------------------------------------- resolving
const RESOLVERS = {
  soundcloud: resolveSoundcloud, bandcamp: resolveBandcamp, spotify: resolveSpotify, deezer: resolveDeezer, 'yandex-music': resolveYandexMusic,
  'apple-music': resolveAppleMusic, qobuz: resolveQobuz,
  nowplaying: async (target) => ({ items: [matchItem('nowplaying', target.id, { title: target.title, artists: target.artist ? [target.artist] : [], album: target.album, duration: target.duration, cover: target.artwork })] }),
};

/** One target's rows: { items, protected? }. Never throws. */
export async function resolveTarget(target, context) {
  try {
    const resolver = target && Object.prototype.hasOwnProperty.call(RESOLVERS, target.provider) ? RESOLVERS[target.provider] : null;
    return resolver ? await resolver(target, context || {}) : { items: [] };
  } catch {
    return { items: [] };
  }
}

/**
 * A matched track's file, found on YouTube Music when it is downloaded: its song search, the closest result's player, the
 * sound of the container wanted ('m4a': AAC, 'webm': Opus; the other one when the video has none), best first.
 * { url, format, size, title, videoId, tags: { cover } } or null.
 */
export async function resolveMatch(match, { fetch: fetchImplementation, format = 'm4a' }) {
  try {
    const videoId = await findOnYoutubeMusic(match, { fetch: fetchImplementation });
    if (!videoId) return null;
    const response = await youtubePlayer(videoId, { fetch: fetchImplementation, music: true });
    const sounds = youtubeMedia(response, { music: true }).filter((row) => row.kind === 'audio' && row.url);
    const wanted = SOUND_CONTAINERS[format] || 'm4a';
    const row = sounds.find((candidate) => candidate.format === wanted) || sounds[0];
    if (!row) return null;
    const thumbnails = (response.videoDetails.thumbnail && response.videoDetails.thumbnail.thumbnails) || [];
    const cover = largestImage(thumbnails);
    return { url: row.url, format: row.format, size: row.size || 0, title: row.title, videoId, ...(cover ? { tags: { cover } } : {}) };
  } catch {
    return null;
  }
}
