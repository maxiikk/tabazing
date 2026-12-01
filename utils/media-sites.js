// The sites' own players and APIs, for the media downloader (utils/media-downloads.js): what a page's video is on YouTube,
// Vimeo, VK, SoundCloud... read the way yt-dlp's extractors read it, as rows of every quality the site has.
//
// Each site module has the same three parts:
//   - pageHints(): run in every frame of the page (world MAIN), what only the page knows (embed ids, a player's setup);
//   - targetsOf({ pageUrl, frameUrls, hints }): what there is to ask about on this page;
//   - resolveTarget(target, { fetch, pageFetch, pageUrl }): the rows, from the site's API.
// What they answer is checked here (siteItem) like anything else a page gives. Answers are kept a few minutes.
import { youtubeVideoId, youtubePlayer, youtubeMedia, youtubePlaylist } from './youtube.js';
import * as music from './music.js';
import * as providers from './providers.js';
import * as social from './social.js';
import * as adult from './adult-sites.js';
import * as videoHosts from './video-hosts.js';
import { MEDIA_KINDS } from './media-files.js';

const RESOLVED_MILLISECONDS = 5 * 60 * 1000;
const TARGETS_MAX = 20;
const YOUTUBE_FRAMES_MAX = 3;

const youtubeListOf = (url) => {
  try {
    const parsed = new URL(url);
    return /(^|\.)youtube\.com$/.test(parsed.hostname) ? parsed.searchParams.get('list') || '' : '';
  } catch { return ''; }
};

// ---------------------------------------------------------------------------------------------------------- YouTube
const youtube = {
  provider: 'youtube',
  pageHints: null,
  targetsOf({ pageUrl, frameUrls = [], hints = [] }) {
    const targets = [];
    const music = /^https:\/\/music\.youtube\.com\//.test(String(pageUrl));
    // (a player that embeds YouTube only once it starts, as Plyr and Vidstack do, names it in a hint)
    const embeds = (Array.isArray(hints) ? hints : []).filter((hint) => hint && hint.provider === 'embed').map((hint) => hint.url);
    for (const url of [pageUrl, ...frameUrls, ...embeds]) {
      const id = youtubeVideoId(url);
      if (!id || targets.some((target) => target.id === id) || targets.length > YOUTUBE_FRAMES_MAX) continue;
      targets.push({ provider: 'youtube', id, music: /^https:\/\/music\.youtube\.com\//.test(String(url)) });
    }
    const list = youtubeListOf(pageUrl);
    if (/^[\w-]{10,64}$/.test(list) && !list.startsWith('RD')) targets.push({ provider: 'youtube', list, music });
    return targets;
  },
  async resolveTarget(target, { fetch }) {
    if (target.list) return { items: await playlistRows(target, fetch) };
    const player = await youtubePlayer(target.id, { fetch, music: target.music });
    const items = youtubeMedia(player, { music: target.music }).map((item) => ({ ...item, provider: 'youtube' }));
    // (the largest picture isn't made for every video: the next one is)
    const picture = items.find((item) => item.kind === 'image');
    if (picture) {
      const largest = await fetch(picture.url, { method: 'HEAD', credentials: 'omit' }).then((response) => response.ok, () => false);
      if (!largest) picture.url = picture.url.replace('maxresdefault', 'hqdefault');
    }
    const status = player && player.playabilityStatus && player.playabilityStatus.status;
    return { items, ...(items.length ? {} : { failed: status || 'empty' }) };
  },
};

/** A playlist's videos as rows resolved when downloaded (in the quality chosen then), as 4K Video Downloader lists them. */
async function playlistRows({ list, music }, fetch) {
  const playlist = await youtubePlaylist(list, { fetch });
  const host = music ? 'music.youtube.com' : 'www.youtube.com';
  return playlist.entries.map((entry, index) => ({
    key: `youtube:${entry.videoId}:playlist`, provider: 'youtube', kind: music ? 'audio' : 'video', format: music ? 'm4a' : 'mp4',
    url: `https://${host}/watch?v=${entry.videoId}`, title: entry.title, duration: entry.duration, thumbnail: `https://i.ytimg.com/vi/${entry.videoId}/mqdefault.jpg`,
    resolve: { provider: 'youtube', id: entry.videoId, ...(music ? { music: true } : {}) }, playlist: { title: playlist.title, index: index + 1 },
  }));
}

/**
 * The row of a resolved video to download for the quality wanted: `quality` 'audio' (the best sound), a height ('1080': the
 * highest not above it) or 'best'; null when there is none.
 */
export function pickSiteItem(items, { quality = 'best' } = {}) {
  const usable = items.filter((item) => !item.live && !item.protected && !item.resolve);
  const sounds = usable.filter((item) => item.kind === 'audio').sort((a, b) => (b.bitrate - a.bitrate) || ((b.format === 'm4a') - (a.format === 'm4a')));
  if (quality === 'audio') return sounds[0] || null;
  const pictures = usable.filter((item) => item.kind === 'video').sort((a, b) => (b.height - a.height) || (b.size - a.size));
  const limit = Number(quality) || Infinity;
  return pictures.find((item) => !(item.height > limit)) || pictures[pictures.length - 1] || sounds[0] || null;
}

/** The site modules, in the order their rows are listed (each named by `provider`; a module of many sites, by what it covers). */
export const SITES = Object.freeze([
  youtube,
  { provider: 'music', pageHints: music.pageHints, targetsOf: music.targetsOf, resolveTarget: music.resolveTarget },
  { provider: 'players', pageHints: providers.pageHints, targetsOf: providers.targetsOf, resolveTarget: providers.resolveTarget },
  { provider: 'hosts', pageHints: videoHosts.pageHints, targetsOf: videoHosts.targetsOf, resolveTarget: videoHosts.resolveTarget },
  { provider: 'social', pageHints: social.pageHints, targetsOf: social.targetsOf, resolveTarget: social.resolveTarget },
  { provider: 'adult', pageHints: adult.pageHints, targetsOf: adult.targetsOf, resolveTarget: adult.resolveTarget },
]);

/** What the pages of music services are: the list opens on Audio there. */
export const MUSIC_PAGE = /^https:\/\/(?:music\.youtube\.com|(?:[\w-]+\.)?soundcloud\.com|[\w-]+\.bandcamp\.com|open\.spotify\.com|(?:www\.)?deezer\.com|music\.yandex\.\w+|music\.apple\.com|(?:listen\.)?tidal\.com|music\.amazon\.[\w.]+|(?:play\.|www\.)?qobuz\.com)\//;

/** Every site's targets on this page: [{ site, target }], at most TARGETS_MAX. */
export function siteTargets({ pageUrl, frameUrls = [], hints = [] }) {
  const targets = [];
  for (const site of SITES) {
    let found = [];
    try { found = site.targetsOf({ pageUrl, frameUrls, hints }) || []; } catch {}
    for (const target of found) if (target && typeof target === 'object' && targets.length < TARGETS_MAX) targets.push({ site, target });
  }
  return targets;
}

const resolved = new Map(); // a target, as text -> { time, promise of { items, protected? } }
const targetKey = (site, target) => `${site.provider || ''}|${JSON.stringify(target)}`;

/** One target's rows (checked), asked again only after a few minutes; never throws. */
export function resolveSite({ site, target }, context) {
  const key = targetKey(site, target);
  const kept = resolved.get(key);
  if (kept && Date.now() - kept.time < RESOLVED_MILLISECONDS) return kept.promise;
  const promise = Promise.resolve().then(() => site.resolveTarget(target, context)).then((answer) => ({
    items: ((answer && Array.isArray(answer.items) && answer.items) || []).slice(0, 300).map(siteItem).filter(Boolean),
    protected: !!answer && answer.protected === true,
  }), () => ({ items: [], protected: false }));
  resolved.set(key, { time: Date.now(), promise });
  promise.then((answer) => { if (!answer.items.length && !answer.protected) resolved.delete(key); }); // (a failure is tried again next time)
  for (const [name, entry] of resolved) if (Date.now() - entry.time >= RESOLVED_MILLISECONDS) resolved.delete(name);
  return promise;
}
/** For the tests: nothing kept. */
export function forgetSites() { resolved.clear(); }

// ------------------------------------------------------------------------------------------------- what a site says, checked
const text = (value, max = 200) => (typeof value === 'string' ? value.slice(0, max) : '');
const number = (value) => (Number.isFinite(value) && value > 0 ? value : 0);
const webUrl = (value) => (typeof value === 'string' && /^https?:\/\//i.test(value) && value.length <= 8192 ? value : '');
const formatOf = (value) => (typeof value === 'string' && /^[a-z0-9]{1,8}$/.test(value) ? value : '');
const flag = (name, value) => (value === true ? { [name]: true } : {});

function soundOf(raw) {
  if (!raw || typeof raw !== 'object' || !webUrl(raw.url) || !formatOf(raw.format)) return null;
  return { url: raw.url, format: raw.format, size: number(raw.size) };
}
function variantOf(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const audio = soundOf(raw.audio);
  const url = webUrl(raw.url), format = formatOf(raw.format);
  return {
    ...(url ? { url } : {}), ...(format ? { format } : {}), height: number(raw.height), width: number(raw.width), bandwidth: number(raw.bandwidth), size: number(raw.size),
    ...(text(raw.codec, 20) ? { codec: text(raw.codec, 20) } : {}), ...(text(raw.quality, 30) ? { quality: text(raw.quality, 30) } : {}),
    ...(audio ? { audio } : {}), ...flag('videoOnly', raw.videoOnly),
  };
}
function headersOf(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const headers = {};
  for (const name of ['Referer', 'Origin']) if (webUrl(raw[name])) headers[name] = raw[name];
  return Object.keys(headers).length ? headers : null;
}
function tagsOf(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const tags = {};
  for (const name of ['title', 'artist', 'album', 'date']) if (text(raw[name])) tags[name] = text(raw[name]);
  if (webUrl(raw.cover)) tags.cover = raw.cover;
  return Object.keys(tags).length ? tags : null;
}
function matchOf(raw) {
  if (!raw || typeof raw !== 'object' || !text(raw.title)) return null;
  const artists = (Array.isArray(raw.artists) ? raw.artists : []).map((artist) => text(artist)).filter(Boolean).slice(0, 10);
  return { title: text(raw.title), artists, album: text(raw.album), duration: number(raw.duration) };
}
function resolveOf(raw) {
  if (!raw || typeof raw !== 'object' || !/^[\w-]{1,30}$/.test(raw.provider || '') || !/^[\w.:-]{1,100}$/.test(raw.id || '')) return null;
  return { provider: raw.provider, id: raw.id, ...flag('music', raw.music) };
}
function playlistOf(raw) {
  if (!raw || typeof raw !== 'object' || !(Number.isInteger(raw.index) && raw.index > 0)) return null;
  return { title: text(raw.title), index: raw.index };
}

/** A site module's row, checked (a page's data can be anything), or null. A song only named (`match`) links to its search on YouTube Music. */
export function siteItem(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const match = matchOf(raw.match);
  const url = webUrl(raw.url) || (match ? `https://music.youtube.com/search?q=${encodeURIComponent([match.artists.join(', '), match.title].filter(Boolean).join(' - '))}` : '');
  const format = formatOf(raw.format), key = text(raw.key, 300);
  const kind = MEDIA_KINDS.includes(raw.kind) ? raw.kind : null;
  if (!url || !format || !key || !kind) return null;
  const thumbnail = webUrl(raw.thumbnail);
  const audio = soundOf(raw.audio), headers = headersOf(raw.headers), tags = tagsOf(raw.tags), resolve = resolveOf(raw.resolve), playlist = playlistOf(raw.playlist);
  const variants = (Array.isArray(raw.variants) ? raw.variants : []).slice(0, 20).map(variantOf).filter(Boolean);
  return {
    key, url, kind, format, provider: text(raw.provider, 30),
    ...(text(raw.title) ? { title: text(raw.title) } : {}), ...(thumbnail ? { thumbnail } : {}),
    duration: number(raw.duration), size: number(raw.size), height: number(raw.height), width: number(raw.width), bitrate: number(raw.bitrate),
    ...(text(raw.quality, 30) ? { quality: text(raw.quality, 30) } : {}), ...(text(raw.codec, 20) ? { codec: text(raw.codec, 20) } : {}),
    ...flag('estimated', raw.estimated), ...flag('live', raw.live), ...flag('protected', raw.protected), ...flag('videoOnly', raw.videoOnly), ...flag('automatic', raw.automatic),
    ...(audio ? { audio } : {}), ...(variants.length > 1 ? { variants } : {}), ...(headers ? { headers } : {}), ...(tags ? { tags } : {}), ...(match ? { match } : {}),
    ...(resolve ? { resolve } : {}), ...(playlist ? { playlist } : {}),
    sources: [playlist ? 'playlist' : 'site'],
  };
}
