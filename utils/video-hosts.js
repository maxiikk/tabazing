// Video hosts for the media downloader (utils/media-sites.js), read the way yt-dlp's extractors read them: Twitch videos and
// live channels (its clips are in providers.js), Kick, Odysee, Rumble, PeerTube, Bluesky, Pinterest, Imgur, Coub, the Internet
// Archive, TED, BitChute and 9GAG.
//   - one row per quality (other files of that quality are its variants); a separate sound track goes with each picture-only
//     file (`audio`) and is a row of its own; an HLS master is a row when there is no file (and a live stream's only row);
//   - subtitles, a post's pictures and an archive item's files are rows too.
// `fetch` and `pageFetch` are passed in (the background's own; the tests give fake ones). No chrome.*.

const TARGETS_MAX = 20;
const TEXT_MAX = 8 * 1024 * 1024;
const MEDIA_MAX = 100;
const ARCHIVE_ROWS_MAX = 200;
const BLUESKY_TITLE_MAX = 72;
const JSON_TYPE = 'application/json';
const TWITCH_HEADERS = Object.freeze({ 'Client-ID': 'ue6666qo983tsx6so1t0vnawi233wa', 'Content-Type': 'text/plain;charset=UTF-8' });
const TWITCH_PLAYER = 'params:{platform:"web",playerBackend:"mediaplayer",playerType:"site"}';
const TWITCH_RESERVED = new Set(['directory', 'downloads', 'jobs', 'p', 'settings', 'subscriptions', 'inventory', 'wallet', 'drops', 'friends',
  'messages', 'search', 'store', 'turbo', 'prime', 'bits', 'login', 'signup', 'logout', 'videos', 'collections', 'team', 'event', 'broadcast',
  'moderator', 'popout', 'u', 'embed', 'payments', 'privacy', 'legal', 'user', 'products', 'creatorcamp', 'following', 'activate']);
const KICK_PLAYBACK = JSON.stringify({ video_player: { player: {} }, video_session: {}, user_session: { non_personalised_ads: true } });
const KICK_RESERVED = new Set(['video', 'videos', 'categories', 'category', 'search', 'auth', 'browse', 'following', 'dashboard', 'settings',
  'subscriptions', 'terms-of-service', 'privacy-policy', 'community-guidelines', 'dmca-policy', 'faq', 'contact', 'careers', 'about', 'legal',
  'help', 'signup', 'login', 'transactions', 'clips', 'drops', 'partner-program', 'kick-studio']);
const ODYSEE_API = 'https://api.na-backend.odysee.com/api/v1/proxy';
const ODYSEE_HEADERS = Object.freeze({ Referer: 'https://odysee.com/' });
const ODYSEE_PATH = /^\/(?:\$\/(?:embed|download)\/)?((?:@[^$@:/?#&]+(?::[\da-f]{1,40})?\/)?[^$@:/?#&]+(?::[\da-f]{1,40})?|[^$@:/?#&]+\/[\da-f]{1,40})\/?$/;
const ODYSEE_UNSUPPORTED = new Set(['binary', 'document', 'image', 'model', 'software']);
const RUMBLE_EMBED = /rumble\.com\\?\/embed\\?\/(?:[\da-z]+\.)?(v[\da-z]+)/;
const PEERTUBE_ID = /^(?:[\da-zA-Z]{22}|[\da-fA-F]{8}-(?:[\da-fA-F]{4}-){3}[\da-fA-F]{12})$/;
const BLUESKY_API = 'https://public.api.bsky.app/xrpc';
const PINTEREST_HEADERS = Object.freeze({ 'X-Pinterest-PWS-Handler': 'www/[username].js' });
const IMGUR_CLIENT_ID = '546c25a59c58ad7';
const IMGUR_RESERVED = new Set(['upload', 'user', 'search', 'signin', 'register', 'account', 'emerald', 'privacy', 'rules', 'about', 'apps',
  'vidgif', 'memegen', 'removalrequest', 'settings', 'notifications', 'random', 'gallery', 'topic', 'hot', 'new', 'top', 'blog', 'jobs',
  'advertise', 'help']);
const BITCHUTE_API = 'https://api.bitchute.com/api/beta';
const CODEC_RANKS = Object.freeze({ h264: 0, h265: 1, vp9: 2, vp8: 3, av1: 4 });
const IMAGE_FORMATS = Object.freeze({ jpg: 'jpg', jpeg: 'jpg', png: 'png', webp: 'webp', gif: 'gif', avif: 'avif' });
const AUDIO_FORMATS = Object.freeze({ mp3: 'mp3', m4a: 'm4a', aac: 'aac', ogg: 'ogg', oga: 'ogg', opus: 'opus', flac: 'flac', wav: 'wav' });
const MIME_FORMATS = Object.freeze({ 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a',
  'audio/ogg': 'ogg', 'audio/flac': 'flac', 'audio/wav': 'wav', 'text/vtt': 'vtt', 'application/x-subrip': 'srt' });
const ARCHIVE_KINDS = Object.freeze({
  mp4: 'video', m4v: 'video', webm: 'video', mkv: 'video', ogv: 'video', mov: 'video', avi: 'video', mpg: 'video', mpeg: 'video', wmv: 'video', flv: 'video',
  mp3: 'audio', ogg: 'audio', oga: 'audio', opus: 'audio', flac: 'audio', wav: 'audio', m4a: 'audio', aac: 'audio', aiff: 'audio', wma: 'audio',
  jpg: 'image', jpeg: 'image', png: 'image', gif: 'image', webp: 'image', tif: 'image', tiff: 'image',
  srt: 'subtitle', vtt: 'subtitle',
});
const ARCHIVE_FORMATS = Object.freeze({ jpeg: 'jpg', tiff: 'tif' });
const ARCHIVE_SKIPPED = new Set(['Thumbnail', 'Item Tile', 'Spectrogram', 'JPEG Thumb', 'Metadata', 'Archive BitTorrent']);
const SITES = Object.freeze({
  twitch: /^(?:(?:www|go|m)\.)?twitch\.tv$/,
  kick: /^(?:www\.)?kick\.com$/,
  odysee: /^(?:www\.)?odysee\.com$/,
  rumble: /^(?:www\.)?rumble\.com$/,
  bluesky: /^(?:www\.)?bsky\.app$/,
  pinterest: /^(?:[\w-]+\.)?pinterest\.(?:com|fr|de|ch|jp|cl|ca|it|co\.uk|nz|ru|com\.au|at|pt|co\.kr|es|com\.mx|dk|ph|th|com\.uy|co|nl|info|kr|ie|vn|com\.vn|ec|mx|in|pe|co\.at|hu|co\.in|co\.nz|id|com\.ec|com\.py|tw|be|uk|com\.bo|com\.pe)$/,
  imgur: /^(?:(?:i|www|m)\.)?imgur\.com$/,
  coub: /^(?:www\.)?coub\.com$/,
  archive: /^(?:www\.)?archive\.org$/,
  ted: /^(?:www\.|embed\.|embed-ssl\.)?ted\.com$/,
  bitchute: /^(?:(?:www|old)\.)?bitchute\.com$/,
  ninegag: /^(?:(?:www|m)\.)?9gag\.com$/,
});

// ------------------------------------------------------------------------------------------------------- in the page
/** Runs in the web page (every frame, world MAIN): a Rumble page's player id, a PeerTube instance's video. Never throws. */
export function pageHints() {
  const hints = [];
  const attempt = (work) => { try { work(); } catch {} };

  if (/(?:^|\.)rumble\.com$/.test(location.hostname)) attempt(() => {
    for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
      const match = /rumble\.com\\?\/embed\\?\/(?:[\da-z]+\.)?(v[\da-z]+)/.exec(script.textContent || '');
      if (match) {
        hints.push({ provider: 'rumble', id: match[1], page: true });
        return;
      }
    }
  });

  attempt(() => {
    const platform = document.querySelector('meta[property="og:platform"]');
    if (!platform || !/^peertube$/i.test(platform.getAttribute('content') || '')) return;
    const match = /^\/(?:w|videos\/(?:watch|embed))\/([\da-zA-Z]{22}|[\da-fA-F]{8}-(?:[\da-fA-F]{4}-){3}[\da-fA-F]{12})(?:[/?#]|$)/.exec(location.pathname);
    if (match) hints.push({ provider: 'peertube', id: match[1], origin: location.origin });
  });

  return hints;
}

// ------------------------------------------------------------------------------------------------------- what to ask
const text = (value, max = 200) => (typeof value === 'string' ? value.trim().slice(0, max) : typeof value === 'number' ? String(value) : '');
const number = (value) => (Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : 0);
const webUrl = (value) => (typeof value === 'string' && /^https?:\/\//i.test(value) && value.length <= 8192 ? value : '');
const absoluteUrl = (value, base) => {
  if (typeof value !== 'string' || !value) return '';
  try { return webUrl(new URL(value.startsWith('//') ? `https:${value}` : value, base).href); } catch { return ''; }
};
const pathOf = (url) => { try { return new URL(url).pathname; } catch { return ''; } };
const hostOf = (url) => { try { return new URL(url).hostname; } catch { return ''; } };
const jsonOf = (value) => { try { return JSON.parse(value); } catch { return null; } };
const listOf = (value) => (Array.isArray(value) ? value : []);
const objectOf = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});
const extensionOf = (value) => ((/\.([a-z\d]{2,5})$/i.exec(value || '') || [])[1] || '').toLowerCase();
const isPlaylist = (url) => extensionOf(pathOf(url)) === 'm3u8';

/** Seconds from a number or an "h:mm:ss" / "m:ss" text, or 0. */
function durationOf(value) {
  if (typeof value === 'string' && /^\d+(?::\d{1,2}){1,2}(?:\.\d+)?$/.test(value.trim())) {
    return value.trim().split(':').reduce((total, part) => total * 60 + Number(part), 0);
  }
  return number(value);
}

const ENTITIES = Object.freeze({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' });
function decodeEntities(value) {
  return String(value || '').replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (entity, decimal, hexadecimal, name) => {
    if (decimal || hexadecimal) {
      const code = parseInt(decimal || hexadecimal, decimal ? 10 : 16);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
    }
    return Object.hasOwn(ENTITIES, name.toLowerCase()) ? ENTITIES[name.toLowerCase()] : entity;
  });
}

/** Each site's addresses (its pages, its players' frames): a target, or null. */
const ADDRESSES = [
  (url) => {
    if (url.hostname === 'player.twitch.tv') {
      const video = (/^v?(\d{1,20})$/.exec(url.searchParams.get('video') || '') || [])[1];
      if (video) return { provider: 'twitch', id: `v${video}`, video };
      const channel = (/^\w{2,25}$/.exec(url.searchParams.get('channel') || '') || [])[0];
      return channel ? { provider: 'twitch', id: `live-${channel.toLowerCase()}`, channel: channel.toLowerCase() } : null;
    }
    if (!SITES.twitch.test(url.hostname)) return null;
    const video = /^\/(?:videos|[^/]+\/v(?:ideo)?)\/(\d{1,20})(?:[/?#]|$)/.exec(url.pathname)
      || (/^\/\w+\/schedule\/?$/.test(url.pathname) && /^(\d{1,20})$/.exec(url.searchParams.get('vodID') || ''));
    if (video) return { provider: 'twitch', id: `v${video[1]}`, video: video[1] };
    const channel = ((/^\/(\w{2,25})\/?$/.exec(url.pathname) || [])[1] || '').toLowerCase();
    return channel && !TWITCH_RESERVED.has(channel) ? { provider: 'twitch', id: `live-${channel}`, channel } : null;
  },
  (url) => {
    if (url.hostname === 'player.kick.com') {
      const channel = ((/^\/([\w-]{1,50})\/?$/.exec(url.pathname) || [])[1] || '').toLowerCase();
      return channel ? { provider: 'kick', id: `live-${channel}`, channel } : null;
    }
    if (!SITES.kick.test(url.hostname)) return null;
    const clip = /^\/[\w-]+\/clips\/(clip_[\w-]+)\/?$/.exec(url.pathname)
      || (/^\/[\w-]+\/?$/.test(url.pathname) && /^(clip_[\w-]+)$/.exec(url.searchParams.get('clip') || ''));
    if (clip) return { provider: 'kick', id: clip[1], clip: clip[1] };
    const video = (/^\/[\w-]+\/videos\/([\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})\/?$/i.exec(url.pathname) || [])[1];
    if (video) return { provider: 'kick', id: video.toLowerCase(), video: video.toLowerCase() };
    const channel = ((/^\/([\w-]{1,50})\/?$/.exec(url.pathname) || [])[1] || '').toLowerCase();
    return channel && !KICK_RESERVED.has(channel) ? { provider: 'kick', id: `live-${channel}`, channel } : null;
  },
  (url) => {
    const match = SITES.odysee.test(url.hostname) && ODYSEE_PATH.exec(url.pathname);
    if (!match) return null;
    let name = match[1].startsWith('@') ? match[1].replace(/:/g, '#') : match[1].replace(/\//g, ':');
    try { name = decodeURIComponent(name); } catch { return null; }
    return name.length <= 300 ? { provider: 'odysee', id: name, uri: `lbry://${name}` } : null;
  },
  (url) => {
    if (!SITES.rumble.test(url.hostname)) return null;
    const embed = (/^\/embed\/(?:[\da-z]+\.)?(v[\da-z]{1,20})(?:[/?#]|$)/.exec(url.pathname) || [])[1];
    if (embed) return { provider: 'rumble', id: embed, embed };
    const page = (/^\/(v(?!ideos)[\w.-]{1,300})\.html$/.exec(url.pathname) || [])[1];
    return page ? { provider: 'rumble', id: page.slice(0, 100), url: `${url.origin}${url.pathname}` } : null;
  },
  (url) => {
    const id = (/^\/videos\/embed\/([^/?#]+)\/?$/.exec(url.pathname) || [])[1] || '';
    return PEERTUBE_ID.test(id) ? { provider: 'peertube', id, origin: url.origin } : null;
  },
  (url) => {
    const match = SITES.bluesky.test(url.hostname) && /^\/profile\/([\w.:-]{3,253})\/post\/([\w~.:-]{1,64})\/?$/.exec(url.pathname);
    return match ? { provider: 'bluesky', id: match[2], handle: match[1] } : null;
  },
  (url) => {
    const match = SITES.pinterest.test(url.hostname) && /^\/pin\/(?:[\w-]*--)?(\d{1,25})\/?$/.exec(url.pathname);
    return match ? { provider: 'pinterest', id: match[1] } : null;
  },
  (url) => {
    if (!SITES.imgur.test(url.hostname)) return null;
    const album = (/^\/a\/(?:[^/?#]+-)?([a-zA-Z\d]{5,10})(?:\/embed)?\/?$/.exec(url.pathname) || [])[1];
    if (album) return { provider: 'imgur', id: album, type: 'album' };
    const gallery = (/^\/(?:gallery|(?:t(?:opic)?|r)\/[^/]+)\/(?:[^/?#]+-)?([a-zA-Z\d]{5,10})\/?$/.exec(url.pathname) || [])[1];
    if (gallery) return { provider: 'imgur', id: gallery, type: 'gallery' };
    const media = (/^\/(?:[^/?#]+-)?([a-zA-Z\d]{5,10})(?:\.[a-z\d]{3,4})?(?:\/embed)?\/?$/.exec(url.pathname) || [])[1];
    return media && !IMGUR_RESERVED.has(media.toLowerCase()) ? { provider: 'imgur', id: media, type: 'media' } : null;
  },
  (url) => {
    const match = SITES.coub.test(url.hostname) && /^\/(?:view|embed|coubs)\/([\da-z]{1,20})(?:[/?#]|$)/.exec(url.pathname);
    return match ? { provider: 'coub', id: match[1] } : null;
  },
  (url) => {
    const match = SITES.archive.test(url.hostname) && /^\/(?:details|embed|download)\/([\w.-]{1,100})(?:\/(.+?))?\/?$/.exec(url.pathname);
    if (!match) return null;
    let file = '';
    try { file = decodeURIComponent(match[2] || ''); } catch { return null; }
    return { provider: 'archive', id: file ? `${match[1]}/${file}`.slice(0, 300) : match[1], identifier: match[1], ...(file ? { file } : {}) };
  },
  (url) => {
    const match = SITES.ted.test(url.hostname) && /^\/talks\/(?:lang\/[^/]+\/)?([\w-]{1,200})\/?$/.exec(url.pathname);
    return match ? { provider: 'ted', id: match[1] } : null;
  },
  (url) => {
    const match = SITES.bitchute.test(url.hostname) && /^\/(?:video|embed|torrent\/[^/]+)\/([\w-]{1,30})\/?$/.exec(url.pathname);
    return match ? { provider: 'bitchute', id: match[1] } : null;
  },
  (url) => {
    const match = SITES.ninegag.test(url.hostname) && /^\/gag\/(\w{5,12})\/?$/.exec(url.pathname);
    return match ? { provider: 'ninegag', id: match[1] } : null;
  },
];

function addressTarget(value) {
  let url;
  try { url = new URL(value); } catch { return null; }
  if (!/^https?:$/.test(url.protocol)) return null;
  for (const read of ADDRESSES) {
    const target = read(url);
    if (target) return target;
  }
  return null;
}

/** A hint of the page (from pageHints()) as a target, or null. */
function hintTarget(hint) {
  const id = text(hint.id, 100);
  switch (hint.provider) {
    case 'rumble': return /^v[\da-z]{1,20}$/.test(id) ? { provider: 'rumble', id, embed: id } : null;
    case 'peertube': return PEERTUBE_ID.test(id) && /^https?:\/\/[^/]+$/.test(hint.origin || '') ? { provider: 'peertube', id, origin: hint.origin } : null;
    default: return null;
  }
}

/** What there is to ask about on this page: the page itself, its frames (embeds), what its frames' pageHints() found. */
export function targetsOf({ pageUrl, frameUrls = [], hints = [] } = {}) {
  const targets = [];
  const known = new Set();
  const add = (target, frameUrl) => {
    if (!target || targets.length >= TARGETS_MAX) return;
    const name = `${target.provider}:${target.id}`;
    if (known.has(name)) return;
    known.add(name);
    targets.push({ ...target, ...(webUrl(frameUrl) ? { frameUrl } : {}) });
  };
  const page = webUrl(pageUrl);
  const pageHinted = listOf(hints).some((hint) => hint && hint.provider === 'rumble' && hint.page === true);
  const pageTarget = page ? addressTarget(page) : null;
  // A Rumble page's own hint names its player, which the page itself would only name after being read again.
  if (!(pageHinted && pageTarget && pageTarget.provider === 'rumble' && pageTarget.url)) add(pageTarget, page);
  for (const frameUrl of listOf(frameUrls)) if (webUrl(frameUrl)) add(addressTarget(frameUrl), frameUrl);
  for (const hint of listOf(hints)) if (hint && typeof hint === 'object') add(hintTarget(hint), webUrl(hint.frameUrl) || page);
  return targets;
}

// ------------------------------------------------------------------------------------------------------- asking
/** A request's answer, however it was made: { ok, status, url (after redirects), text }; never throws. */
async function answerOf(send, url, init = {}) {
  try {
    const response = await send(url, init);
    if (!response) return { ok: false, status: 0, url, text: '' };
    const body = typeof response.text === 'function' ? await response.text() : typeof response.text === 'string' ? response.text : '';
    return { ok: !!response.ok, status: Number(response.status) || 0, url: webUrl(response.url) || url, text: String(body).slice(0, TEXT_MAX) };
  } catch {
    return { ok: false, status: 0, url, text: '' };
  }
}

/** The JSON of a request's answer when it was a success, or null. */
async function jsonFrom(send, url, init) {
  const answer = await answerOf(send, url, init);
  return answer.ok ? jsonOf(answer.text) : null;
}

/** The frame of the tab that is on `site` (the frame the target was found in, else the page), or ''. */
function siteFrame(target, pageUrl, site) {
  for (const url of [target.frameUrl, pageUrl]) if (webUrl(url) && site.test(hostOf(url))) return url;
  return '';
}

/** How to ask a site: from inside its page when the tab is on it (its cookies and origin), and from the background, with the user's cookies. */
function sendersOf(target, { fetch, pageFetch, pageUrl }, site) {
  const frameUrl = siteFrame(target, pageUrl, site);
  const senders = [];
  if (frameUrl && typeof pageFetch === 'function') senders.push((url, init) => pageFetch(url, { ...init, frameUrl }));
  senders.push((url, init) => fetch(url, { ...init, credentials: 'include' }));
  return senders;
}

/** The first of the senders' answers that `read` makes something of, or null. */
async function firstOf(senders, url, init, read) {
  for (const send of senders) {
    const answer = await answerOf(send, url, init);
    const found = answer.ok ? read(answer.text) : null;
    if (found) return found;
  }
  return null;
}

// ------------------------------------------------------------------------------------------------------- the rows
const LANGUAGE_NAMES = (() => { try { return new Intl.DisplayNames(['en'], { type: 'language' }); } catch { return null; } })();
function languageName(code) {
  try { return (LANGUAGE_NAMES && LANGUAGE_NAMES.of(code)) || code; } catch { return code; }
}

const imageFormat = (url) => IMAGE_FORMATS[extensionOf(pathOf(url))] || 'jpg';
const audioFormat = (url, fallback = 'm4a') => AUDIO_FORMATS[extensionOf(pathOf(url))] || fallback;
const subtitleFormat = (url) => (extensionOf(pathOf(url)) === 'srt' ? 'srt' : 'vtt');

/** A video's quality label: its shorter side ("720p" for 1280×720 and for 720×1280). */
function qualityOf({ width = 0, height = 0, quality = '' }) {
  if (text(quality, 20)) return text(quality, 20);
  const side = width && height ? Math.min(width, height) : height;
  return side ? `${side}p` : 'video';
}

/** row(suffix, fields): an Item of this video. */
function rowMaker({ provider, id, title = '', thumbnail = '', duration = 0, headers = null }) {
  const common = {
    provider, ...(title ? { title } : {}), ...(webUrl(thumbnail) ? { thumbnail } : {}), ...(duration ? { duration } : {}), ...(headers ? { headers: { ...headers } } : {}),
    sources: ['site'],
  };
  return (suffix, fields) => ({ key: `${provider}:${id}:${suffix}`, ...common, ...fields });
}

/** The best sound track (the most bits; the first when none says). */
const bestAudio = (audios) => audios.filter((audio) => webUrl(audio.url)).sort((first, second) => (second.bandwidth || 0) - (first.bandwidth || 0))[0] || null;

/**
 * One video's rows. versions: [{ url, format, height, width, codec, size, bandwidth, quality?, videoOnly? }], one row per quality (the
 * others of that quality its variants: with sound first, then MP4, then H.264, then the most bits; a picture-only one gets the best
 * sound to join it with); stream: { url, format, live?, always? }, a row when there is no file (or `always`, after the files);
 * audios: [{ url, format, bandwidth, size }], the best one a row; subtitles: [{ url, format?, language, label?, automatic? }];
 * images: [{ url, width, height }].
 */
function mediaRows(video, { versions = [], stream = null, audios = [], subtitles = [], images = [] }) {
  const row = rowMaker(video);
  const duration = video.duration || 0;
  const audio = bestAudio(audios);
  const sound = audio ? { url: audio.url, format: audio.format, size: audio.size || 0 } : null;
  const rows = [];
  const groups = new Map();
  for (const version of versions) {
    if (!webUrl(version.url)) continue;
    const quality = qualityOf(version);
    if (!groups.has(quality)) groups.set(quality, []);
    groups.get(quality).push({ ...version, quality, ...(version.videoOnly && sound ? { videoOnly: false, audio: sound } : {}) });
  }
  const level = ([quality, group]) => parseInt(quality, 10) || Math.max(0, ...group.map((version) => version.height || 0));
  const rank = (codec) => (Object.hasOwn(CODEC_RANKS, codec) ? CODEC_RANKS[codec] : 9);
  for (const [quality, group] of [...groups].sort((first, second) => level(second) - level(first))) {
    group.sort((first, second) => Number(!!first.videoOnly) - Number(!!second.videoOnly) || Number(first.format !== 'mp4') - Number(second.format !== 'mp4')
      || rank(first.codec) - rank(second.codec) || (second.bandwidth || 0) - (first.bandwidth || 0));
    const [main] = group;
    const estimate = !main.size && main.bandwidth && duration ? Math.round((main.bandwidth * duration) / 8) : 0;
    const variants = group.map(({ url, format, height = 0, width = 0, codec = '', size = 0, bandwidth = 0, audio: joined, videoOnly }) => ({
      url, format, height, width, ...(codec ? { codec } : {}), size, bandwidth, quality, ...(joined ? { audio: joined } : {}), ...(videoOnly ? { videoOnly } : {}),
    }));
    rows.push(row(quality, {
      kind: 'video', url: main.url, format: main.format, height: main.height || 0, width: main.width || 0, quality, size: main.size || estimate,
      ...(estimate ? { estimated: true } : {}), ...(main.codec ? { codec: main.codec } : {}), ...(main.audio ? { audio: main.audio } : {}),
      ...(main.videoOnly ? { videoOnly: true } : {}), ...(variants.length > 1 ? { variants } : {}),
    }));
  }
  if (stream && webUrl(stream.url) && (stream.always || !rows.length)) {
    rows.push(row(stream.format, { kind: 'video', url: stream.url, format: stream.format, ...(stream.live ? { live: true } : {}) }));
  }
  if (audio) {
    const kilobits = Math.round((audio.bandwidth || 0) / 1000);
    const estimate = !audio.size && audio.bandwidth && duration ? Math.round((audio.bandwidth * duration) / 8) : 0;
    rows.push(row('audio', {
      kind: 'audio', url: audio.url, format: audio.format, size: audio.size || estimate, ...(estimate ? { estimated: true } : {}),
      ...(kilobits ? { bitrate: kilobits, quality: `${kilobits} kbps` } : {}),
    }));
  }
  images.filter((image) => webUrl(image.url)).forEach((image, index, all) => {
    rows.push(row(all.length > 1 ? `image:${index + 1}` : 'image', { kind: 'image', url: image.url, format: imageFormat(image.url), height: image.height || 0, width: image.width || 0, thumbnail: image.url, duration: 0 }));
  });
  if (!rows.length) return rows;
  const languages = new Set();
  for (const subtitle of subtitles) {
    const language = subtitle.language || 'und';
    if (!webUrl(subtitle.url) || languages.has(language)) continue;
    languages.add(language);
    const label = subtitle.label || languageName(language);
    rows.push(row(`subtitle:${language}`, {
      kind: 'subtitle', url: subtitle.url, format: subtitle.format || subtitleFormat(subtitle.url), title: video.title ? `${video.title} (${label})` : label, quality: language,
      duration: 0, ...(subtitle.automatic ? { automatic: true } : {}),
    }));
  }
  return rows;
}

// ---------------------------------------------------------------------------------------------------------- Twitch
function usherUrl(path, token) {
  const query = new URLSearchParams({
    allow_source: 'true', allow_audio_only: 'true', platform: 'web', player: 'twitchweb', supported_codecs: 'av1,h265,h264',
    playlist_include_framerate: 'true', sig: token.signature, token: token.value,
  });
  return `https://usher.ttvnw.net/${path}.m3u8?${query}`;
}

/** A video (VOD) or a live channel: its HLS master, from the player's access token (GraphQL) and usher. */
async function twitch(target, { fetch }) {
  const video = /^\d{1,20}$/.test(target.video || '') ? target.video : '';
  const channel = /^\w{2,25}$/.test(target.channel || '') ? target.channel.toLowerCase() : '';
  if (!video && !channel) return { items: [] };
  const query = video
    ? `{video(id:"${video}"){title lengthSeconds previewThumbnailURL(width:1280,height:720) status owner{displayName}} videoPlaybackAccessToken(id:"${video}",${TWITCH_PLAYER}){value signature}}`
    : `{user(login:"${channel}"){displayName stream{title previewImageURL(width:1280,height:720)} broadcastSettings{title}} streamPlaybackAccessToken(channelName:"${channel}",${TWITCH_PLAYER}){value signature}}`;
  const answer = await jsonFrom(fetch, 'https://gql.twitch.tv/gql', { method: 'POST', headers: TWITCH_HEADERS, body: JSON.stringify({ query }) });
  const data = objectOf(answer && answer.data);
  const token = objectOf(data.videoPlaybackAccessToken || data.streamPlaybackAccessToken);
  if (typeof token.value !== 'string' || typeof token.signature !== 'string') return { items: [] };
  if (video) {
    const details = data.video;
    if (!details) return { items: [] };
    const url = usherUrl(`vod/${video}`, token);
    // Subscriber-only videos get a token that usher then refuses.
    const playlist = await answerOf(fetch, url);
    if (!playlist.ok || !playlist.text.includes('#EXTM3U')) return { items: [] };
    const thumbnail = webUrl(details.previewThumbnailURL);
    const recording = details.status === 'RECORDING' || /404_processing/.test(thumbnail);
    const row = rowMaker({
      provider: 'twitch', id: `v${video}`, title: text(details.title) || text(objectOf(details.owner).displayName), thumbnail: recording ? '' : thumbnail,
      duration: number(details.lengthSeconds),
    });
    return { items: [row('hls', { kind: 'video', url, format: 'hls', ...(recording ? { live: true } : {}) })] };
  }
  const user = objectOf(data.user);
  const stream = user.stream;
  if (!stream) return { items: [] };
  const row = rowMaker({
    provider: 'twitch', id: `live-${channel}`, title: text(stream.title) || text(objectOf(user.broadcastSettings).title) || text(user.displayName) || channel,
    thumbnail: webUrl(stream.previewImageURL),
  });
  return { items: [row('hls', { kind: 'video', url: usherUrl(`api/channel/hls/${channel}`, token), format: 'hls', live: true })] };
}

// ---------------------------------------------------------------------------------------------------------- Kick
/** A clip, a past broadcast (its HLS master, with its subtitles inside) or a live channel. The API is behind Cloudflare: asked from the tab when it is on Kick. */
async function kick(target, context) {
  const senders = sendersOf(target, context, SITES.kick);
  const accept = { headers: { Accept: JSON_TYPE } };
  if (target.clip) {
    if (!/^clip_[\w-]{1,60}$/.test(target.clip)) return { items: [] };
    const clip = await firstOf(senders, `https://kick.com/api/v2/clips/${target.clip}`, accept, (body) => objectOf(jsonOf(body)).clip || null);
    const url = clip && (webUrl(clip.clip_url) || webUrl(clip.video_url));
    if (!url) return { items: [] };
    const format = isPlaylist(url) ? 'hls' : 'mp4';
    const row = rowMaker({ provider: 'kick', id: target.clip, title: text(clip.title) || text(objectOf(clip.channel).username), thumbnail: webUrl(clip.thumbnail_url), duration: number(clip.duration) });
    return { items: [row(format, { kind: 'video', url, format })] };
  }
  if (target.video) {
    if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(target.video)) return { items: [] };
    const session = await firstOf(senders, `https://web.kick.com/api/v1/stream/${target.video}/playback`, {
      method: 'POST', headers: { Accept: JSON_TYPE, 'Content-Type': JSON_TYPE }, body: KICK_PLAYBACK,
    }, (body) => {
      const data = objectOf(jsonOf(body));
      return webUrl(objectOf(data.playback_url).vod) ? data : null;
    });
    if (!session) return { items: [] };
    const details = objectOf(session.video_session);
    if (details.video_encryption_type && details.video_encryption_type !== 'NONE') return { items: [], protected: true };
    const row = rowMaker({ provider: 'kick', id: target.video, title: text(details.video_title), duration: number(details.video_duration) });
    return { items: [row('hls', { kind: 'video', url: session.playback_url.vod, format: 'hls' })] };
  }
  if (!/^[\w-]{1,50}$/.test(target.channel || '')) return { items: [] };
  const channel = await firstOf(senders, `https://kick.com/api/v2/channels/${target.channel}`, accept, (body) => {
    const data = objectOf(jsonOf(body));
    return 'livestream' in data ? data : null;
  });
  const live = channel && channel.livestream;
  if (!live || !webUrl(channel.playback_url)) return { items: [] };
  const row = rowMaker({
    provider: 'kick', id: `live-${target.channel}`, title: text(live.session_title) || text(objectOf(channel.user).username) || target.channel,
    thumbnail: webUrl(objectOf(live.thumbnail).url),
  });
  return { items: [row('hls', { kind: 'video', url: channel.playback_url, format: 'hls', live: true })] };
}

// ---------------------------------------------------------------------------------------------------------- Odysee
async function odyseeCall(fetch, method, params) {
  const data = await jsonFrom(fetch, `${ODYSEE_API}?m=${method}`, { method: 'POST', headers: { 'Content-Type': 'application/json-rpc' }, body: JSON.stringify({ method, params }) });
  return data && data.result && typeof data.result === 'object' ? data.result : null;
}

/** A claim (resolve), its stream (get; its HLS master when the player redirects to one, else the uploaded file), or its channel's live stream. */
async function odysee(target, { fetch }) {
  const uri = typeof target.uri === 'string' && target.uri.startsWith('lbry://') ? target.uri : '';
  if (!uri) return { items: [] };
  const resolved = await odyseeCall(fetch, 'resolve', { urls: uri });
  const claim = objectOf(resolved && (resolved[uri] || Object.values(resolved)[0]));
  const value = objectOf(claim.value);
  if (!/^[\da-f]{40}$/.test(claim.claim_id || '') || claim.error) return { items: [] };
  const source = objectOf(value.source), media = objectOf(value.video);
  const kind = value.stream_type === 'audio' ? 'audio' : 'video';
  const video = {
    provider: 'odysee', id: claim.claim_id, title: text(value.title) || text(claim.name), thumbnail: webUrl(objectOf(value.thumbnail).url),
    duration: number(media.duration || objectOf(value.audio).duration), headers: ODYSEE_HEADERS,
  };
  const row = rowMaker(video);
  if (value.stream_type === 'video' || value.stream_type === 'audio') {
    const streaming = webUrl(objectOf(await odyseeCall(fetch, 'get', { uri })).streaming_url);
    if (!streaming) return { items: [] };
    const head = await answerOf(fetch, streaming, { method: 'HEAD', headers: ODYSEE_HEADERS });
    if (isPlaylist(head.url)) return { items: [row('hls', { kind, url: head.url, format: 'hls' })] };
    const format = MIME_FORMATS[source.media_type] || extensionOf(source.name) || 'mp4';
    const width = number(media.width), height = number(media.height);
    const quality = kind === 'video' ? qualityOf({ width, height }) : 'audio';
    return { items: [row(quality, { kind, url: streaming, format, size: number(source.size), width, height, ...(kind === 'video' ? { quality } : {}) })] };
  }
  const channel = objectOf(claim.signing_channel).claim_id;
  if (claim.value_type !== 'stream' || ODYSEE_UNSUPPORTED.has(value.stream_type) || !/^[\da-f]{40}$/.test(channel || '')) return { items: [] };
  const live = objectOf(objectOf(await jsonFrom(fetch, `https://api.odysee.live/livestream/is_live?channel_claim_id=${channel}`)).data);
  const url = live.Live ? webUrl(live.VideoURL) : '';
  return { items: url ? [row('hls', { kind: 'video', url, format: 'hls', live: true })] : [] };
}

// ---------------------------------------------------------------------------------------------------------- Rumble
/** A player's files (embedJS): every MP4 / WebM quality, the sound, the HLS master when there is no file, the captions. */
async function rumble(target, context) {
  let id = target.embed || '';
  if (!id && webUrl(target.url)) {
    const page = await firstOf(sendersOf(target, context, SITES.rumble), target.url, {}, (body) => body);
    id = (RUMBLE_EMBED.exec(page || '') || [])[1] || '';
  }
  if (!/^v[\da-z]{1,20}$/.test(id)) return { items: [] };
  const data = objectOf(await jsonFrom(context.fetch, `https://rumble.com/embedJS/u3/?request=video&ver=2&v=${id}`));
  const versions = [], audios = [];
  let stream = null;
  for (const [type, entries] of Object.entries(objectOf(data.ua))) {
    if (type === 'tar' || type === 'timeline') continue;
    const files = Array.isArray(entries) ? entries.map((entry) => [0, entry]) : Object.entries(objectOf(entries));
    for (const [height, entry] of files) {
      const url = webUrl(objectOf(entry).url);
      if (!url) continue;
      const meta = objectOf(entry.meta);
      if (type === 'hls') stream = stream || { url, format: 'hls' };
      else if (type === 'audio') audios.push({ url, format: audioFormat(url), bandwidth: number(meta.bitrate) * 1000, size: number(meta.size) });
      else versions.push({ url, format: type === 'webm' ? 'webm' : 'mp4', height: number(meta.h) || number(height), width: number(meta.w), size: number(meta.size), bandwidth: number(meta.bitrate) * 1000 });
    }
  }
  const video = {
    provider: 'rumble', id, title: text(decodeEntities(data.title)), thumbnail: webUrl(data.i) || webUrl(objectOf(listOf(data.t)[0]).i), duration: number(data.duration),
  };
  if (Number(data.live) === 2) return { items: stream ? [rowMaker(video)('hls', { kind: 'video', url: stream.url, format: 'hls', live: true })] : [] };
  const subtitles = Object.entries(objectOf(data.cc)).map(([language, entry]) => ({ url: absoluteUrl(objectOf(entry).path, 'https://rumble.com/'), language, label: text(objectOf(entry).language) }));
  return { items: mediaRows(video, { versions, stream, audios, subtitles }) };
}

// ---------------------------------------------------------------------------------------------------------- PeerTube
/** Any instance's video (api/v1/videos): its web videos and HLS files per resolution (picture-only ones joined with the sound file), the captions. */
async function peertube(target, { fetch }) {
  const origin = /^https?:\/\/[^/]+$/.test(target.origin || '') ? target.origin : '';
  if (!origin || !PEERTUBE_ID.test(target.id)) return { items: [] };
  const base = `${origin}/api/v1/videos/${target.id}`;
  const [answer, captions] = await Promise.all([jsonFrom(fetch, base), jsonFrom(fetch, `${base}/captions`)]);
  const data = objectOf(answer);
  if (!data.uuid && !data.name) return { items: [] };
  const playlists = listOf(data.streamingPlaylists).map(objectOf);
  const versions = [], audios = [];
  for (const file of [...listOf(data.files), ...playlists.flatMap((playlist) => listOf(playlist.files))].map(objectOf)) {
    const url = absoluteUrl(file.fileUrl, origin);
    if (!url) continue;
    const resolution = number(objectOf(file.resolution).id), size = number(file.size);
    if (!resolution || file.hasVideo === false) audios.push({ url, format: 'm4a', size });
    else versions.push({ url, format: extensionOf(pathOf(url)) === 'webm' ? 'webm' : 'mp4', height: number(file.height) || resolution, width: number(file.width), size, quality: `${resolution}p`, ...(file.hasAudio === false ? { videoOnly: true } : {}) });
  }
  const playlist = webUrl((playlists.find((entry) => webUrl(entry.playlistUrl)) || {}).playlistUrl);
  const video = {
    provider: 'peertube', id: /^[\da-f-]{36}$/i.test(data.uuid || '') ? data.uuid : target.id, title: text(data.name),
    thumbnail: absoluteUrl(data.previewPath || data.thumbnailPath, origin), duration: number(data.duration),
  };
  if (data.isLive) return { items: playlist ? [rowMaker(video)('hls', { kind: 'video', url: playlist, format: 'hls', live: true })] : [] };
  const subtitles = listOf(objectOf(captions).data).map(objectOf).map((caption) => ({
    url: absoluteUrl(caption.fileUrl || caption.captionPath, origin), language: text(objectOf(caption.language).id, 20), label: text(objectOf(caption.language).label),
    ...(caption.automaticallyGenerated ? { automatic: true } : {}),
  }));
  return { items: mediaRows(video, { versions, stream: playlist ? { url: playlist, format: 'hls' } : null, audios: versions.length ? audios : [], subtitles }) };
}

// ---------------------------------------------------------------------------------------------------------- Bluesky
/** The server that keeps an account's files (its DID document), or bsky.social. */
async function blueskyServer(fetch, did) {
  const address = did.startsWith('did:web:') ? `https://${did.slice(8)}/.well-known/did.json` : `https://plc.directory/${did}`;
  const document = objectOf(await jsonFrom(fetch, address));
  const service = listOf(document.service).map(objectOf).find((entry) => entry.type === 'AtprotoPersonalDataServer');
  return webUrl(service && service.serviceEndpoint).replace(/\/$/, '') || 'https://bsky.social';
}

/** A post's media and the media of the post it quotes: [{ owner (that post), view (the embed as shown), record (the embed as posted) }]. */
function blueskyEmbeds(post) {
  const embeds = [];
  const add = (owner, view, record) => {
    if (!view || typeof view !== 'object') return;
    if (view.media) add(owner, view.media, objectOf(record).media);
    else if (webUrl(view.playlist) || Array.isArray(view.images) || Array.isArray(view.items)) embeds.push({ owner, view, record: objectOf(record) });
  };
  add(post, post.embed, objectOf(post.record).embed);
  const quote = objectOf(post.embed).record;
  const quoted = objectOf(objectOf(quote).record || quote);
  if (quoted.value && Array.isArray(quoted.embeds)) add(quoted, quoted.embeds[0], objectOf(quoted.value).embed);
  return embeds;
}

function blueskyTitle(owner) {
  const words = text(objectOf(owner.record || owner.value).text, 1000).replace(/\s+/g, ' ');
  if (words) return words.length > BLUESKY_TITLE_MAX ? `${words.slice(0, BLUESKY_TITLE_MAX - 1).trim()}…` : words;
  return text(objectOf(owner.author).displayName) || text(objectOf(owner.author).handle);
}

/** A post (getPostThread): its video (the uploaded file, kept by the author's server, and the HLS master), its pictures, its captions. */
async function bluesky(target, { fetch }) {
  if (!/^[\w.:-]{3,253}$/.test(target.handle || '') || !/^[\w~.:-]{1,64}$/.test(target.id)) return { items: [] };
  const query = new URLSearchParams({ uri: `at://${target.handle}/app.bsky.feed.post/${target.id}`, depth: '0', parentHeight: '0' });
  const post = objectOf(objectOf(objectOf(await jsonFrom(fetch, `${BLUESKY_API}/app.bsky.feed.getPostThread?${query}`)).thread).post);
  if (!post.uri) return { items: [] };
  const servers = new Map();
  const blobUrl = async (did, cid) => {
    if (!servers.has(did)) servers.set(did, blueskyServer(fetch, did));
    return `${await servers.get(did)}/xrpc/com.atproto.sync.getBlob?${new URLSearchParams({ did, cid })}`;
  };
  const items = [];
  for (const { owner, view, record } of blueskyEmbeds(post)) {
    const id = (/\/([\w~.:-]{1,64})$/.exec(owner.uri || '') || [])[1];
    if (!id) continue;
    const did = text(objectOf(owner.author).did, 300);
    const title = blueskyTitle(owner);
    const videos = webUrl(view.playlist) ? [{ view, record }] : listOf(view.items).filter((item) => webUrl(objectOf(item).playlist)).map((item) => ({ view: item, record: {} }));
    const pictures = [...listOf(view.images), ...listOf(view.items)].map(objectOf).filter((image) => webUrl(image.fullsize));
    for (const [index, entry] of videos.entries()) {
      const posted = objectOf(entry.record.video), size = objectOf(entry.view.aspectRatio);
      const cid = text(entry.view.cid, 200) || text(objectOf(posted.ref).$link, 200);
      const original = did.startsWith('did:') && cid ? await blobUrl(did, cid) : '';
      const subtitles = [];
      for (const caption of listOf(entry.record.captions).map(objectOf)) {
        const captionCid = text(objectOf(objectOf(caption.file).ref).$link, 200);
        if (captionCid && original) subtitles.push({ url: await blobUrl(did, captionCid), format: MIME_FORMATS[objectOf(caption.file).mimeType] || 'vtt', language: text(caption.lang, 20) || 'und' });
      }
      items.push(...mediaRows({ provider: 'bluesky', id: index ? `${id}-${index + 1}` : id, title, thumbnail: webUrl(entry.view.thumbnail) }, {
        versions: original ? [{ url: original, format: MIME_FORMATS[posted.mimeType] || 'mp4', width: number(size.width), height: number(size.height), size: number(posted.size) }] : [],
        stream: { url: entry.view.playlist, format: 'hls', always: true },
        subtitles,
      }));
    }
    if (pictures.length) {
      items.push(...mediaRows({ provider: 'bluesky', id, title, thumbnail: webUrl(pictures[0].thumb || pictures[0].thumbnail) }, {
        images: pictures.map((image) => ({ url: image.fullsize, width: number(objectOf(image.aspectRatio).width), height: number(objectOf(image.aspectRatio).height) })),
      }));
    }
  }
  return { items };
}

// ---------------------------------------------------------------------------------------------------------- Pinterest
/** A pin (PinResource): its video's files (and of each page of a story pin), and its original picture. Pins of other sites' videos are left to those sites. */
async function pinterest(target, { fetch }) {
  if (!/^\d{1,25}$/.test(target.id)) return { items: [] };
  const options = encodeURIComponent(JSON.stringify({ options: { field_set_key: 'unauth_react_main_pin', id: target.id } }));
  const pin = objectOf(objectOf(objectOf(await jsonFrom(fetch, `https://www.pinterest.com/resource/PinResource/get/?data=${options}`, { headers: PINTEREST_HEADERS })).resource_response).data);
  if (!pin.id) return { items: [] };
  if (String(pin.domain || '').toLowerCase() !== 'uploaded by user' && webUrl(objectOf(pin.embed).src)) return { items: [] };
  const title = text(pin.title) || text(pin.grid_title);
  const lists = [objectOf(pin.videos).video_list, ...listOf(objectOf(pin.story_pin_data).pages).flatMap((page) => listOf(objectOf(page).blocks).map((block) => objectOf(objectOf(block).video).video_list))]
    .filter((list) => list && typeof list === 'object');
  const items = [];
  const seen = new Set();
  for (const list of lists) {
    const versions = [];
    let stream = null, duration = 0, thumbnail = '';
    for (const [name, entry] of Object.entries(list).map(([name, entry]) => [name, objectOf(entry)])) {
      const url = webUrl(entry.url);
      if (!url || seen.has(url)) continue;
      seen.add(url);
      duration = duration || number(entry.duration) / 1000;
      thumbnail = thumbnail || webUrl(entry.thumbnail);
      if (/hls/i.test(name) || isPlaylist(url)) stream = stream || { url, format: 'hls' };
      else versions.push({ url, format: 'mp4', width: number(entry.width), height: number(entry.height) });
    }
    const id = items.length ? `${target.id}-${lists.indexOf(list) + 1}` : target.id;
    items.push(...mediaRows({ provider: 'pinterest', id, title, thumbnail, duration }, { versions, stream }));
  }
  const original = objectOf(objectOf(pin.images).orig);
  if (webUrl(original.url)) {
    items.push(...mediaRows({ provider: 'pinterest', id: target.id, title }, { images: [{ url: original.url, width: number(original.width), height: number(original.height) }] }));
  }
  return { items };
}

// ---------------------------------------------------------------------------------------------------------- Imgur
/** A post, an album or a gallery (the post API): every picture, every video, and each animated picture as an MP4 too. */
async function imgur(target, { fetch }) {
  if (!/^[a-zA-Z\d]{5,10}$/.test(target.id)) return { items: [] };
  const call = async (endpoint) => {
    const data = objectOf(await jsonFrom(fetch, `https://api.imgur.com/post/v1/${endpoint}/${target.id}?client_id=${IMGUR_CLIENT_ID}&include=media`));
    return Array.isArray(data.media) ? data : null;
  };
  const post = target.type === 'media' ? await call('media') : (await call('albums')) || (target.type === 'gallery' ? await call('media') : null);
  if (!post) return { items: [] };
  const items = [];
  for (const media of post.media.slice(0, MEDIA_MAX).map(objectOf)) {
    const id = /^[a-zA-Z\d]{5,10}$/.test(media.id || '') ? media.id : '';
    const url = webUrl(media.url);
    if (!id || !url) continue;
    const metadata = objectOf(media.metadata);
    const width = number(media.width), height = number(media.height), size = number(media.size);
    const moving = media.type === 'video' || metadata.is_animated === true;
    const row = rowMaker({
      provider: 'imgur', id, title: text(metadata.title) || text(post.title) || text(metadata.description), thumbnail: moving ? `https://i.imgur.com/${id}h.jpg` : url,
      duration: number(metadata.duration),
    });
    const quality = qualityOf({ width, height });
    if (media.type === 'video') items.push(row(quality, { kind: 'video', url, format: extensionOf(pathOf(url)) === 'webm' ? 'webm' : 'mp4', width, height, size, quality }));
    else {
      if (moving) items.push(row(quality, { kind: 'video', url: `https://i.imgur.com/${id}.mp4`, format: 'mp4', width, height, quality }));
      items.push(row('image', { kind: 'image', url, format: imageFormat(url), width, height, size, duration: 0 }));
    }
  }
  return { items };
}

// ---------------------------------------------------------------------------------------------------------- Coub
/** A coub (api/v2/coubs): the shared video (with its sound), the picture-only loops per size, and the sound track. */
async function coub(target, { fetch }) {
  if (!/^[\da-z]{1,20}$/.test(target.id)) return { items: [] };
  const data = objectOf(await jsonFrom(fetch, `https://coub.com/api/v2/coubs/${target.id}.json`));
  const files = objectOf(data.file_versions), html5 = objectOf(files.html5), dimensions = objectOf(data.dimensions);
  const video = { provider: 'coub', id: target.id, title: text(data.title), thumbnail: webUrl(data.picture), duration: number(data.duration) };
  const items = [];
  const shared = webUrl(objectOf(files.share).default);
  if (shared) items.push(rowMaker(video)('share', { kind: 'video', url: shared, format: 'mp4' }));
  const versions = [['high', 'big'], ['med', 'med']].map(([level, dimension]) => {
    const file = objectOf(objectOf(html5.video)[level]);
    const [width, height] = listOf(dimensions[dimension]);
    return { url: webUrl(file.url), format: 'mp4', size: number(file.size), width: number(width), height: number(height), videoOnly: true };
  });
  const audios = ['high', 'med'].map((level) => objectOf(objectOf(html5.audio)[level])).map((file) => ({ url: webUrl(file.url), format: audioFormat(file.url, 'mp3'), size: number(file.size) }));
  // The sound loops longer than the picture: they are rows of their own, never joined.
  items.push(...mediaRows(video, { versions }), ...mediaRows(video, { audios }));
  return { items };
}

// ---------------------------------------------------------------------------------------------------------- Internet Archive
/** An item's files (metadata API): every original video, sound, picture and subtitle file, and the video and sound files made from them. */
async function archive(target, { fetch }) {
  const identifier = /^[\w.-]{1,100}$/.test(target.identifier || '') ? target.identifier : '';
  if (!identifier) return { items: [] };
  const data = objectOf(await jsonFrom(fetch, `https://archive.org/metadata/${identifier}`));
  const metadata = objectOf(data.metadata);
  const kindOf = (file) => ARCHIVE_KINDS[extensionOf(file.name)] || '';
  const files = listOf(data.files).map(objectOf).filter((file) => typeof file.name === 'string' && file.name && kindOf(file) && !file.private
    && !ARCHIVE_SKIPPED.has(file.format) && (file.source === 'original' || (file.source === 'derivative' && ['video', 'audio'].includes(kindOf(file)))));
  const byName = new Map(files.map((file) => [file.name, file]));
  const chosen = target.file ? files.filter((file) => file.name === target.file || file.original === target.file) : files;
  const ordered = [];
  for (const file of chosen.filter((entry) => entry.source === 'original')) ordered.push(file, ...chosen.filter((entry) => entry.source === 'derivative' && entry.original === file.name));
  ordered.push(...chosen.filter((entry) => !ordered.includes(entry)));
  const single = files.filter((file) => file.source === 'original' && ['video', 'audio'].includes(kindOf(file))).length <= 1;
  const stem = (name) => name.split('/').pop().replace(/\.[^.]+$/, '');
  const items = ordered.slice(0, ARCHIVE_ROWS_MAX).map((file) => {
    const kind = kindOf(file), extension = extensionOf(file.name);
    const source = byName.get(file.original) || file;
    const url = `https://archive.org/download/${identifier}/${file.name.split('/').map(encodeURIComponent).join('/')}`;
    const width = number(file.width), height = number(file.height);
    const quality = kind === 'video' && height ? qualityOf({ width, height }) : text(file.format, 30);
    return {
      key: `archive:${identifier}:${file.name}`.slice(0, 300), provider: 'archive', kind, url, format: ARCHIVE_FORMATS[extension] || extension,
      title: text(file.title) || text(source.title) || (single && kind !== 'image' ? text(metadata.title) : stem(source.name)) || identifier,
      thumbnail: kind === 'image' ? url : `https://archive.org/services/img/${identifier}`, duration: ['video', 'audio'].includes(kind) ? durationOf(file.length) : 0,
      size: number(file.size), height, width, ...(quality ? { quality } : {}), sources: ['site'],
    };
  });
  return { items };
}

// ---------------------------------------------------------------------------------------------------------- TED
/** A talk (its page's __NEXT_DATA__): the MP4 files and the HLS master. Talks that are only on YouTube give nothing. */
async function ted(target, { fetch }) {
  if (!/^[\w-]{1,200}$/.test(target.id)) return { items: [] };
  const answer = await answerOf(fetch, `https://www.ted.com/talks/${target.id}`);
  const next = answer.ok ? /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(answer.text) : null;
  const talk = objectOf(objectOf(objectOf(next && jsonOf(next[1])).props).pageProps).videoData;
  if (!talk || typeof talk !== 'object') return { items: [] };
  const player = objectOf(typeof talk.playerData === 'string' ? jsonOf(talk.playerData) : talk.videoPlayerData || talk.playerData);
  const resources = objectOf(player.resources);
  const versions = listOf(resources.h264).map(objectOf).map((entry) => {
    const bitrate = number(entry.bitrate);
    return { url: webUrl(entry.file), format: 'mp4', bandwidth: bitrate * 1000, ...(bitrate ? { quality: `${bitrate}k` } : {}) };
  });
  const stream = webUrl(objectOf(resources.hls).stream) || webUrl(talk.hlsUrl);
  const sound = webUrl(talk.audioDownload);
  const video = {
    provider: 'ted', id: target.id, title: text(player.name) || text(talk.title), thumbnail: webUrl(player.thumb) || webUrl(objectOf(listOf(talk.primaryImageSet)[0]).url),
    duration: number(talk.duration),
  };
  return { items: mediaRows(video, { versions, stream: stream ? { url: stream, format: 'hls', always: true } : null, audios: sound ? [{ url: sound, format: audioFormat(sound, 'mp3') }] : [] }) };
}

// ---------------------------------------------------------------------------------------------------------- BitChute
/** A video (the beta API): its file (or HLS master) and its details. */
async function bitchute(target, { fetch }) {
  if (!/^[\w-]{1,30}$/.test(target.id)) return { items: [] };
  const init = { method: 'POST', headers: { Accept: JSON_TYPE, 'Content-Type': JSON_TYPE }, body: JSON.stringify({ video_id: target.id }) };
  const [media, details] = await Promise.all([jsonFrom(fetch, `${BITCHUTE_API}/video/media`, init), jsonFrom(fetch, `${BITCHUTE_API}/video`, init)]);
  const url = webUrl(objectOf(media).media_url);
  if (!url) return { items: [] };
  const about = objectOf(details);
  const format = isPlaylist(url) ? 'hls' : 'mp4';
  const row = rowMaker({ provider: 'bitchute', id: target.id, title: text(about.video_name), thumbnail: webUrl(about.thumbnail_url), duration: durationOf(about.duration) });
  return { items: [row(format, { kind: 'video', url, format })] };
}

// ---------------------------------------------------------------------------------------------------------- 9GAG
/** A post (v1/post, behind Cloudflare: asked from the tab when it is on 9GAG): an animated post's MP4 / WebM files, a photo post's picture. */
async function ninegag(target, context) {
  if (!/^\w{5,12}$/.test(target.id)) return { items: [] };
  const post = await firstOf(sendersOf(target, context, SITES.ninegag), `https://9gag.com/v1/post?id=${target.id}`, { headers: { Accept: JSON_TYPE } }, (body) => objectOf(objectOf(jsonOf(body)).data).post || null);
  if (!post) return { items: [] };
  const images = Object.values(objectOf(post.images)).map(objectOf);
  const video = { provider: 'ninegag', id: target.id, title: text(decodeEntities(post.title)) };
  if (post.type === 'Animated') {
    const versions = [];
    for (const image of images.filter((entry) => ['mp4', 'webm'].includes(extensionOf(pathOf(webUrl(entry.url)))))) {
      video.duration = video.duration || number(image.duration);
      const size = { width: number(image.width), height: number(image.height), ...(image.hasAudio === 0 ? { videoOnly: true } : {}) };
      versions.push({ url: image.url, format: extensionOf(pathOf(image.url)), codec: 'h264', ...size });
      for (const codec of ['h265', 'vp9', 'vp8']) {
        const url = webUrl(image[`${codec}Url`]);
        if (url) versions.push({ url, format: extensionOf(pathOf(url)) === 'webm' ? 'webm' : 'mp4', codec, ...size });
      }
    }
    video.thumbnail = webUrl((images.find((entry) => IMAGE_FORMATS[extensionOf(pathOf(webUrl(entry.url)))]) || {}).url);
    return { items: mediaRows(video, { versions }) };
  }
  if (post.type !== 'Photo') return { items: [] };
  const pictures = images.filter((entry) => IMAGE_FORMATS[extensionOf(pathOf(webUrl(entry.url)))]).sort((first, second) => number(second.width) - number(first.width));
  return { items: mediaRows(video, { images: pictures.slice(0, 1).map((picture) => ({ url: picture.url, width: number(picture.width), height: number(picture.height) })) }) };
}

const RESOLVERS = Object.freeze({ twitch, kick, odysee, rumble, peertube, bluesky, pinterest, imgur, coub, archive, ted, bitchute, ninegag });

/** One target's rows: { items, protected? }. Never throws. */
export async function resolveTarget(target, { fetch, pageFetch, pageUrl } = {}) {
  try {
    if (!target || typeof target !== 'object' || typeof fetch !== 'function') return { items: [] };
    const resolve = Object.hasOwn(RESOLVERS, target.provider) ? RESOLVERS[target.provider] : null;
    if (!resolve || typeof target.id !== 'string') return { items: [] };
    return (await resolve(target, { fetch, pageFetch, pageUrl: webUrl(pageUrl) })) || { items: [] };
  } catch {
    return { items: [] };
  }
}
