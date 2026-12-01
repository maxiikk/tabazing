// Video hosts and players, wherever they are (their own site, or embedded in any page), for the media downloader
// (utils/media-sites.js), read the way yt-dlp's extractors read them: Vimeo, Dailymotion, Wistia, Brightcove, JW Player,
// Kaltura, Vidyard, Streamable, Loom, Twitch clips and Rutube from their APIs; any other player (Video.js, Plyr, Clappr,
// Flowplayer, MediaElement, JW Player setups, <video> sources, JSON-LD VideoObject, og:video) from what the page says.
//   - every progressive file is a row of its quality (others of the same height are its versions); the HLS / DASH master is
//     one more row when there is nothing else or when it goes higher than the files; subtitles and the picture are rows too;
//   - DRM sources are left out: a video that has only those is { items: [], protected: true }.
// `fetch` is passed in (the background's own; the tests give a fake one). No chrome.*.

const TARGETS_MAX = 20;
const CHAPTERS_MAX = 20;
const MANIFEST_TEXT_MAX = 2 * 1024 * 1024;
const TWITCH_CLIENT_ID = 'ue6666qo983tsx6so1t0vnawi233wa';
const TWITCH_CLIP_HASH = '2db6a3b20eabf510bd3cf465ae2408834b59eb6b8af89ca73ab1486cacecfb63';
const LOOM_VERSION = '45a5bd4';
const KALTURA_SERVICE = 'https://cdnapisec.kaltura.com';
const KALTURA_CAPTION_FORMATS = Object.freeze({ 1: 'srt', 3: 'vtt' });
const MIME_FORMATS = Object.freeze({
  'application/x-mpegurl': 'hls', 'application/vnd.apple.mpegurl': 'hls', 'audio/mpegurl': 'hls', 'audio/x-mpegurl': 'hls', hls: 'hls',
  'application/dash+xml': 'dash', dash: 'dash', 'video/mp4': 'mp4', mp4: 'mp4', 'video/webm': 'webm', webm: 'webm', 'video/ogg': 'ogv',
  'video/quicktime': 'mov', 'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/mp4': 'm4a', 'audio/aac': 'aac', 'audio/ogg': 'ogg',
  'audio/webm': 'webm', 'audio/flac': 'flac', 'audio/wav': 'wav',
});
const EXTENSION_FORMATS = Object.freeze({
  m3u8: 'hls', mpd: 'dash', mp4: 'mp4', m4v: 'mp4', webm: 'webm', mov: 'mov', ogv: 'ogv', mp3: 'mp3', m4a: 'm4a', aac: 'aac', ogg: 'ogg',
  opus: 'opus', flac: 'flac', wav: 'wav',
});
const AUDIO_FORMATS = Object.freeze(['mp3', 'm4a', 'aac', 'ogg', 'opus', 'flac', 'wav']);
const STREAMABLE_PAGES = Object.freeze(['login', 'signup', 'upload', 'pricing', 'about', 'terms', 'privacy', 'settings', 'documentation', 'clipper', 'tools', 'blog', 'videos']);

// ------------------------------------------------------------------------------------------------------- in the page
/** Runs in the web page (every frame, world MAIN): the embeds and players only the page knows of. Never throws. */
export function pageHints() {
  const hints = [];
  const known = new Set();
  let total = 0;
  const attempt = (work) => { try { work(); } catch {} };
  const add = (hint) => {
    const name = `${hint.provider}|${hint.url || ''}|${hint.account || hint.partner || ''}|${hint.id || ''}`;
    if (hints.length >= 50 || known.has(name)) return;
    const size = JSON.stringify(hint).length;
    if (total + size > 100000) return;
    known.add(name);
    total += size;
    hints.push(hint);
  };
  const textOf = (value) => (typeof value === 'string' ? value.trim().slice(0, 200) : '');
  const absolute = (value) => {
    if (!value) return '';
    try {
      const url = new URL(String(value), location.href).href;
      return /^https?:/.test(url) && url.length <= 2048 ? url : '';
    } catch { return ''; }
  };
  const source = (value, details) => {
    const url = typeof value === 'string' ? absolute(value) : '';
    if (url) add({ provider: 'player', url, ...details });
  };
  const embed = (value) => {
    const url = typeof value === 'string' ? absolute(value) : '';
    if (url) add({ provider: 'embed', url });
  };
  const attribute = (element, name) => element.getAttribute(name) || '';
  const pageTitle = textOf(document.title);

  attempt(() => {
    for (const element of [...document.querySelectorAll('[class*="wistia_async_"]')].slice(0, 20)) {
      const match = /\bwistia_async_([a-z0-9]{10})\b/.exec(attribute(element, 'class'));
      if (match) add({ provider: 'wistia', id: match[1] });
    }
    for (const element of [...document.querySelectorAll('[data-wistia-id], wistia-player[media-id]')].slice(0, 20)) {
      add({ provider: 'wistia', id: attribute(element, 'data-wistia-id') || attribute(element, 'media-id') });
    }
  });
  attempt(() => {
    for (const element of [...document.querySelectorAll('[data-video-id][data-account]')].slice(0, 20)) {
      add({ provider: 'brightcove', account: attribute(element, 'data-account'), player: attribute(element, 'data-player') || 'default', embed: attribute(element, 'data-embed') || 'default', id: attribute(element, 'data-video-id') });
    }
  });
  attempt(() => {
    for (const element of [...document.querySelectorAll('[data-video-jw-id]')].slice(0, 20)) add({ provider: 'jwplayer', id: attribute(element, 'data-video-jw-id') });
  });
  attempt(() => {
    for (const element of [...document.querySelectorAll('.vidyard-player-embed[data-uuid]')].slice(0, 20)) add({ provider: 'vidyard', id: attribute(element, 'data-uuid') });
  });
  attempt(() => {
    for (const element of [...document.querySelectorAll('script[src*="dailymotion.com/player"][data-video], .dailymotion-player[data-video]')].slice(0, 20)) {
      add({ provider: 'dailymotion', id: attribute(element, 'data-video') });
    }
  });
  attempt(() => {
    for (const element of [...document.querySelectorAll('iframe[data-src], iframe[data-lazy-src]')].slice(0, 20)) embed(attribute(element, 'data-src') || attribute(element, 'data-lazy-src'));
  });
  attempt(() => {
    const meta = window.kalturaIframePackageData && window.kalturaIframePackageData.entryResult && window.kalturaIframePackageData.entryResult.meta;
    if (meta && meta.id && meta.partnerId) add({ provider: 'kaltura', partner: String(meta.partnerId), id: String(meta.id) });
    for (const script of [...document.querySelectorAll('script:not([src])')].slice(0, 200)) {
      const code = (script.textContent || '').slice(0, 200000);
      if (!/kWidget|kaltura/i.test(code)) continue;
      const partner = /["']?(?:wid|partner_?id)["']?\s*[:=]\s*["']?_?(\d{3,})/i.exec(code);
      if (!partner) continue;
      for (const match of code.matchAll(/["']?entry_?id["']?\s*[:=]\s*["'](\d_[\da-z]{8})["']/gi)) add({ provider: 'kaltura', partner: partner[1], id: match[1] });
    }
  });

  // The players' own objects
  attempt(() => {
    const players = window.videojs && typeof window.videojs.getPlayers === 'function' ? Object.values(window.videojs.getPlayers() || {}) : [];
    for (const player of players.slice(0, 10)) {
      attempt(() => {
        const information = player.bcinfo, media = player.mediainfo;
        if (information && information.accountId && media && media.id) {
          add({ provider: 'brightcove', account: String(information.accountId), player: String(information.playerId || 'default'), embed: String(information.embedId || 'default'), id: String(media.id) });
          return;
        }
        const thumbnail = absolute(typeof player.poster === 'function' ? player.poster() : '');
        for (const entry of (typeof player.currentSources === 'function' ? player.currentSources() : []).slice(0, 10)) {
          if (entry) source(entry.src, { mime: textOf(entry.type), title: pageTitle, ...(thumbnail ? { thumbnail } : {}) });
        }
      });
    }
  });
  attempt(() => {
    if (typeof window.jwplayer !== 'function') return;
    for (let i = 0; i < 10; i++) {
      const player = window.jwplayer(i);
      if (!player || typeof player.getPlaylist !== 'function') break;
      for (const entry of (player.getPlaylist() || []).slice(0, 20)) {
        if (!entry) continue;
        if (/^[a-zA-Z0-9]{8}$/.test(entry.mediaid || '')) { add({ provider: 'jwplayer', id: entry.mediaid }); continue; }
        const thumbnail = absolute(entry.image || '');
        for (const file of (entry.sources || []).slice(0, 10)) {
          if (file) source(file.file, { mime: textOf(file.type), title: textOf(entry.title) || pageTitle, quality: textOf(file.label), height: Number(file.height) || 0, ...(thumbnail ? { thumbnail } : {}) });
        }
      }
    }
  });
  attempt(() => {
    for (const element of [...document.querySelectorAll('.plyr')].slice(0, 10)) {
      const player = element.plyr;
      if (player && typeof player.source === 'string') source(player.source, { title: pageTitle });
    }
  });
  attempt(() => {
    const instances = window.flowplayer && window.flowplayer.instances;
    for (const instance of [].concat(instances || []).slice(0, 10)) {
      attempt(() => {
        const clip = instance.video || (instance.conf && instance.conf.clip) || {};
        const entries = [].concat(clip.sources || [], clip.src || [], (instance.opts && instance.opts.src) || []);
        for (const entry of entries.slice(0, 10)) source(typeof entry === 'string' ? entry : entry && entry.src, { mime: textOf(entry && entry.type), title: textOf(clip.title) || pageTitle });
      });
    }
  });
  attempt(() => {
    const players = window.mejs && window.mejs.players ? Object.values(window.mejs.players) : [];
    for (const player of players.slice(0, 10)) {
      attempt(() => {
        const media = player.media || {};
        source((typeof media.getSrc === 'function' && media.getSrc()) || (player.node && (player.node.currentSrc || player.node.src)), { title: pageTitle });
      });
    }
  });
  // (Clappr, hls.js, dash.js and Shaka keep no list of their players: only the usual global names are looked at)
  for (const name of ['player', 'videoPlayer', 'clapprPlayer', 'hls', 'dashPlayer', 'shakaPlayer']) {
    attempt(() => {
      const player = window[name];
      if (!player || typeof player !== 'object') return;
      const options = player.options && typeof player.options === 'object' ? player.options : {};
      const entries = [options.source, ...[].concat(options.sources || []), player.url];
      if (typeof player.getSource === 'function') entries.push(player.getSource());
      if (typeof player.getAssetUri === 'function') entries.push(player.getAssetUri());
      for (const entry of entries.slice(0, 10)) if (entry) source(typeof entry === 'string' ? entry : entry.src || entry.source, { mime: textOf(entry.type || entry.mimeType), title: pageTitle });
    });
  }

  attempt(() => {
    for (const video of [...document.querySelectorAll('video')].slice(0, 20)) {
      const thumbnail = absolute(attribute(video, 'poster') || attribute(video, 'data-poster'));
      const details = { title: textOf(attribute(video, 'title')) || pageTitle, ...(thumbnail ? { thumbnail } : {}), ...(Number.isFinite(video.duration) && video.duration > 0 ? { duration: Math.round(video.duration) } : {}) };
      for (const value of [attribute(video, 'src'), attribute(video, 'data-src'), video.currentSrc]) if (value) source(value, details);
      for (const element of [...video.querySelectorAll('source')].slice(0, 10)) {
        const label = textOf(attribute(element, 'label') || attribute(element, 'size') || attribute(element, 'res') || attribute(element, 'data-quality'));
        source(attribute(element, 'src') || attribute(element, 'data-src'), { ...details, mime: textOf(attribute(element, 'type')), quality: label, height: parseInt(label, 10) || 0 });
      }
    }
  });
  attempt(() => {
    const visited = new Set();
    const visit = (value, depth) => {
      if (!value || typeof value !== 'object' || depth > 6 || visited.has(value) || visited.size > 300) return;
      visited.add(value);
      if (Array.isArray(value)) { for (const entry of value) visit(entry, depth + 1); return; }
      if ([].concat(value['@type'] || []).includes('VideoObject')) {
        const thumbnail = [].concat(value.thumbnailUrl || value.thumbnail || []).map((entry) => absolute(typeof entry === 'string' ? entry : (entry && (entry.url || entry.contentUrl)) || '')).find(Boolean);
        const details = { title: textOf(value.name) || pageTitle, ...(thumbnail ? { thumbnail } : {}), ...(typeof value.duration === 'string' ? { duration: value.duration.slice(0, 40) } : {}) };
        source(value.contentUrl, { ...details, mime: textOf(value.encodingFormat) });
        embed(value.embedUrl);
      }
      for (const key of Object.keys(value)) if (key !== '@context') visit(value[key], depth + 1);
    };
    for (const script of [...document.querySelectorAll('script[type="application/ld+json"]')].slice(0, 20)) attempt(() => visit(JSON.parse(script.textContent), 0));
  });
  attempt(() => {
    const meta = (name) => {
      const element = document.querySelector(`meta[property="${name}"], meta[name="${name}"]`);
      return element ? attribute(element, 'content') : '';
    };
    const thumbnail = absolute(meta('og:image'));
    const details = { title: textOf(meta('og:title')) || pageTitle, ...(thumbnail ? { thumbnail } : {}) };
    const video = meta('og:video:secure_url') || meta('og:video:url') || meta('og:video');
    if (video) source(video, { ...details, mime: textOf(meta('og:video:type')), height: Number(meta('og:video:height')) || 0, width: Number(meta('og:video:width')) || 0 });
    const stream = meta('twitter:player:stream');
    if (stream) source(stream, { ...details, mime: textOf(meta('twitter:player:stream:content_type')) });
    embed(meta('twitter:player'));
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
const originOf = (url) => { try { return new URL(url).origin; } catch { return ''; } };

/** A duration as seconds: a number, or ISO 8601 ("PT1M30S", as JSON-LD gives it). */
function secondsOf(value) {
  if (typeof value === 'number') return number(value);
  const match = /^P(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/i.exec(text(value, 40));
  if (!match) return number(value);
  const [, days = 0, hours = 0, minutes = 0, seconds = 0] = match;
  return Math.round(days * 86400 + hours * 3600 + minutes * 60 + Number(seconds));
}

/** What a media address or type says it is: { format, kind }, or null. */
function mediaOf(mime, url) {
  const type = text(mime, 100).split(';')[0].trim().toLowerCase();
  let format = MIME_FORMATS[type] || '';
  if (!format) {
    let path = '';
    try { path = new URL(url).pathname.toLowerCase(); } catch {}
    format = EXTENSION_FORMATS[(/\.([a-z0-9]{2,5})$/.exec(path) || [])[1]] || '';
  }
  if (!format) return null;
  const audio = (type.startsWith('audio/') && format !== 'hls') || AUDIO_FORMATS.includes(format);
  return { format, kind: audio ? 'audio' : 'video' };
}

/** A short name for a long address (FNV-1a). */
function hashOf(value) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 0x01000193);
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/** Each site's addresses (its pages, its players' frames): a target, or null. */
const ADDRESSES = [
  (url) => {
    const match = /^https?:\/\/(?:www\.|player\.)?vimeo\.com\/(?:video\/|(?:channels\/[^/?#]+|groups\/[^/?#]+\/videos|album\/\d+\/video|showcase\/\d+\/video)\/)?(\d+)(?:\/([\da-f]{10}))?(?:[/?#]|$)/i.exec(url.href);
    if (!match) return null;
    const hash = match[2] || url.searchParams.get('h') || '';
    return { provider: 'vimeo', id: match[1], ...(/^[\da-f]{10}$/i.test(hash) ? { hash } : {}) };
  },
  (url) => {
    const match = /^https?:\/\/(?:dai\.ly\/|(?:www\.|touch\.|geo\.)?dailymotion\.[a-z]{2,3}\/(?:(?:embed|crawler|swf)\/)?video\/)([a-z0-9]+)/i.exec(url.href)
      || (/(?:^|\.)dailymotion\.[a-z]{2,3}$/.test(url.hostname) && /^\/player(?:\/[^/]+)?\.html$/.test(url.pathname) && /^([a-z0-9]+)$/i.exec(url.searchParams.get('video') || ''));
    return match ? { provider: 'dailymotion', id: match[1] } : null;
  },
  (url) => {
    const match = /^https?:\/\/(?:[\w-]+\.)*wistia\.(?:net|com)\/(?:embed\/)?(?:iframe|medias)\/([a-z0-9]{10})(?:[/?#.]|$)/.exec(url.href)
      || /^([a-z0-9]{10})$/.exec(url.searchParams.get('wvideo') || url.searchParams.get('wmediaid') || '');
    return match ? { provider: 'wistia', id: match[1] } : null;
  },
  (url) => {
    const match = /^https?:\/\/players\.brightcove\.net\/(\d+)\/([^/]+?)_([^/_]+)\/index\.html$/.exec(`${url.origin}${url.pathname}`);
    const id = url.searchParams.get('videoId') || '';
    return match && /^(?:\d+|ref:[^/?#]{1,200})$/.test(id) ? { provider: 'brightcove', account: match[1], player: match[2], embed: match[3], id } : null;
  },
  (url) => {
    const match = /^https?:\/\/(?:content\.jwplatform|cdn\.jwplayer)\.com\/(?:players|feeds|thumbs|previews|manifests|v2\/media)\/([a-zA-Z0-9]{8})(?=[-_./?#]|$)/.exec(url.href);
    return match ? { provider: 'jwplayer', id: match[1] } : null;
  },
  (url) => {
    if (!/(?:^|\.)kaltura\.com$/.test(url.hostname)) return null;
    let address = url.href;
    try { address = decodeURIComponent(address); } catch {}
    const partner = /(?:\/p\/|partner_id[/=]|wid[/=]_)(\d+)/.exec(address);
    const entry = /entry_?id[/=](\d_[\da-z]{8})/i.exec(address);
    if (!partner || !entry) return null;
    const ks = /flashvars\[ks\]=([\w-]+)/.exec(address);
    return { provider: 'kaltura', partner: partner[1], id: entry[1], service: url.origin, ...(ks ? { ks: ks[1] } : {}) };
  },
  (url) => {
    const match = /^https?:\/\/(?:[\w-]+\.)*vidyard\.com\/watch\/([\w-]{20,})/.exec(url.href)
      || /^https?:\/\/(?:embed|share)\.vidyard\.com\/share\/([\w-]{20,})/.exec(url.href)
      || /^https?:\/\/play\.vidyard\.com\/(?:player\/)?([\w-]{20,}?)(?:\.html|\.json|\.jpg)?(?:[?#]|$)/.exec(url.href);
    return match ? { provider: 'vidyard', id: match[1] } : null;
  },
  (url) => {
    const match = /^https?:\/\/(?:www\.)?streamable\.com\/(?:[es]\/)?([a-z0-9]+)(?:[/?#]|$)/i.exec(url.href);
    return match && !STREAMABLE_PAGES.includes(match[1].toLowerCase()) ? { provider: 'streamable', id: match[1] } : null;
  },
  (url) => {
    const match = /^https?:\/\/(?:www\.)?loom\.com\/(?:share|embed)\/([\da-f]{32})/.exec(url.href);
    return match ? { provider: 'loom', id: match[1] } : null;
  },
  (url) => {
    const match = (url.hostname === 'clips.twitch.tv' && (url.pathname === '/embed' ? /^([\w-]{4,})$/.exec(url.searchParams.get('clip') || '') : /^\/(?:[^/]+\/)?([\w-]{4,})$/.exec(url.pathname)))
      || /^https?:\/\/(?:www\.|go\.|m\.)?twitch\.tv\/(?:[^/?#]+\/)?clip\/([\w-]{4,})/.exec(url.href);
    return match ? { provider: 'twitch', id: match[1] } : null;
  },
  (url) => {
    const match = /^https?:\/\/(?:www\.)?rutube\.ru\/(?:(?:live\/)?video(?:\/private)?|(?:play\/)?embed)\/([\da-f]{32}|\d+)(?:[/?#]|$)/.exec(url.href);
    const key = url.searchParams.get('p') || '';
    return match ? { provider: 'rutube', id: match[1], ...(/^[\w-]{1,100}$/.test(key) ? { key } : {}) } : null;
  },
];

function addressTarget(value, referer) {
  let url;
  try { url = new URL(value); } catch { return null; }
  if (!/^https?:$/.test(url.protocol)) return null;
  for (const read of ADDRESSES) {
    const target = read(url);
    if (target) return { ...target, ...(referer ? { referer } : {}) };
  }
  return null;
}

/** A hint of the page (from pageHints()) as a target, or null. */
function hintTarget(hint, referer) {
  const id = text(hint.id, 300);
  const withReferer = (target) => ({ ...target, ...(referer ? { referer } : {}) });
  switch (hint.provider) {
    case 'wistia': return /^[a-z0-9]{10}$/.test(id) ? withReferer({ provider: 'wistia', id }) : null;
    case 'jwplayer': return /^[a-zA-Z0-9]{8}$/.test(id) ? { provider: 'jwplayer', id } : null;
    case 'vidyard': return /^[\w-]{20,}$/.test(id) ? { provider: 'vidyard', id } : null;
    case 'dailymotion': return /^[a-z0-9]{5,}$/i.test(id) ? { provider: 'dailymotion', id } : null;
    case 'kaltura': return /^\d+$/.test(text(hint.partner)) && /^\d_[\da-z]{8}$/.test(id) ? withReferer({ provider: 'kaltura', partner: text(hint.partner), id }) : null;
    case 'brightcove': {
      const account = text(hint.account), player = text(hint.player) || 'default', embed = text(hint.embed) || 'default';
      const valid = /^\d+$/.test(account) && /^(?:\d+|ref:[^/?#]{1,200})$/.test(id) && /^[\w-]+$/.test(player) && /^[\w-]+$/.test(embed);
      return valid ? withReferer({ provider: 'brightcove', account, player, embed, id }) : null;
    }
    default: return null;
  }
}

/** A file a page's player plays, as a target, or null. */
function playerTarget(hint, referer) {
  const url = webUrl(hint.url);
  const media = url && mediaOf(hint.mime, url);
  if (!media) return null;
  return {
    provider: 'player', id: hashOf(url), url, ...media, title: text(hint.title), thumbnail: webUrl(hint.thumbnail), duration: secondsOf(hint.duration),
    height: number(hint.height), width: number(hint.width), quality: text(hint.quality, 30), ...(referer ? { referer } : {}),
  };
}

/** What there is to ask about on this page: the page itself, its frames (embeds), what its frames' pageHints() found. */
export function targetsOf({ pageUrl, frameUrls = [], hints = [] } = {}) {
  const targets = [], players = [];
  const known = new Set();
  const add = (target) => {
    const name = target && `${target.provider}:${target.account || target.partner || ''}:${target.id}`;
    if (!target || known.has(name) || targets.length >= TARGETS_MAX) return;
    known.add(name);
    targets.push(target);
  };
  const page = webUrl(pageUrl);
  add(addressTarget(page, page));
  for (const frameUrl of Array.isArray(frameUrls) ? frameUrls : []) add(addressTarget(frameUrl, page));
  for (const hint of Array.isArray(hints) ? hints : []) {
    if (!hint || typeof hint !== 'object') continue;
    const referer = webUrl(hint.frameUrl) || page;
    if (hint.provider === 'embed' || hint.provider === 'player') {
      const target = addressTarget(hint.url, referer);
      if (target) add(target);
      else if (hint.provider === 'player') players.push(playerTarget(hint, referer));
    } else add(hintTarget(hint, referer));
  }
  for (const player of players) add(player);
  return targets;
}

// ------------------------------------------------------------------------------------------------------- the rows
async function answerOf(fetchImplementation, url, init = {}) {
  try {
    const response = await fetchImplementation(url, init);
    return { ok: response.ok, status: response.status, body: await response.json() };
  } catch {
    return { ok: false, status: 0, body: null };
  }
}

/** The tallest picture an HLS master (RESOLUTION) or DASH manifest (height="…") offers; 0 when it can't be read. */
async function manifestHeight(fetchImplementation, { url, format, headers }) {
  try {
    const response = await fetchImplementation(url, headers ? { headers } : {});
    if (!response.ok) return 0;
    const body = (await response.text()).slice(0, MANIFEST_TEXT_MAX);
    const pattern = format === 'dash' ? /\bheight="(\d+)"/g : /RESOLUTION=\d+x(\d+)/g;
    return Math.max(0, ...[...body.matchAll(pattern)].map((match) => Number(match[1])));
  } catch {
    return 0;
  }
}

const LANGUAGE_NAMES = (() => { try { return new Intl.DisplayNames(['en'], { type: 'language' }); } catch { return null; } })();
function languageName(code) {
  try { return (LANGUAGE_NAMES && LANGUAGE_NAMES.of(code)) || code; } catch { return code; }
}

/**
 * One video's rows. files: progressive files [{ url, format, height, width, size, bandwidth, codec }] in the order they are
 * preferred; manifest: { url, format: 'hls'|'dash', headers?, live? }; audios: [{ url, format, size, bitrate }];
 * subtitles: [{ url, format, language, label }]; picture: the largest still.
 */
async function videoRows(video, { files = [], manifest = null, audios = [], subtitles = [], picture = '' }, fetchImplementation) {
  const { provider, id, title = '', thumbnail = '', duration = 0, headers = null, live = false } = video;
  const common = {
    provider, ...(title ? { title } : {}), ...(thumbnail ? { thumbnail } : {}), ...(duration ? { duration } : {}), ...(headers ? { headers } : {}),
    ...(live ? { live: true } : {}), sources: ['site'],
  };
  const row = (suffix, fields) => ({ key: `${provider}:${id}:${suffix}`, ...common, ...fields });
  const rows = [];

  const groups = new Map();
  for (const file of files) {
    if (!webUrl(file.url)) continue;
    const quality = file.height ? `${file.height}p` : 'video';
    if (!groups.has(quality)) groups.set(quality, []);
    groups.get(quality).push({ ...file, quality });
  }
  for (const [quality, versions] of [...groups].sort((first, second) => (second[1][0].height || 0) - (first[1][0].height || 0))) {
    const [first] = versions;
    const variants = versions.map(({ url, format, height = 0, width = 0, codec = '', size = 0, bandwidth = 0 }) => ({ url, format, height, width, ...(codec ? { codec } : {}), size, bandwidth, quality }));
    rows.push(row(quality, {
      kind: 'video', url: first.url, format: first.format, height: first.height || 0, width: first.width || 0, size: first.size || 0, quality,
      ...(first.codec ? { codec: first.codec } : {}), ...(variants.length > 1 ? { variants } : {}),
    }));
  }

  if (manifest && webUrl(manifest.url)) {
    const best = Math.max(0, ...rows.map((entry) => entry.height));
    const stream = { kind: 'video', url: manifest.url, format: manifest.format, ...(manifest.live ? { live: true } : {}), ...(manifest.headers ? { headers: manifest.headers } : {}) };
    if (!rows.length) rows.push(row(manifest.format, stream));
    else {
      const height = await manifestHeight(fetchImplementation, manifest);
      if (height > best) rows.push(row(manifest.format, { ...stream, height, quality: `${height}p` }));
    }
  }
  for (const audio of audios) {
    if (!webUrl(audio.url)) continue;
    const kilobits = Math.round(audio.bitrate || 0);
    rows.push(row(`audio:${audio.format}`, { kind: 'audio', url: audio.url, format: audio.format, size: audio.size || 0, ...(kilobits ? { bitrate: kilobits, quality: `${kilobits} kbps` } : {}) }));
  }
  if (!rows.length) return rows;
  for (const subtitle of subtitles) {
    if (!webUrl(subtitle.url)) continue;
    const label = subtitle.label || languageName(subtitle.language);
    rows.push(row(`subtitle:${subtitle.language}`, { kind: 'subtitle', url: subtitle.url, format: subtitle.format, title: title ? `${title} (${label})` : label, quality: subtitle.language, duration: 0 }));
  }
  if (webUrl(picture)) rows.push(row('thumbnail', { kind: 'image', url: picture, format: /\.png(?:[?#]|$)/i.test(picture) ? 'png' : 'jpg', thumbnail: picture, duration: 0 }));
  return rows;
}

// ---------------------------------------------------------------------------------------------------------- Vimeo
async function vimeo(target, { fetch: fetchImplementation, pageUrl }) {
  const referer = webUrl(target.referer) || webUrl(pageUrl) || 'https://vimeo.com/';
  const query = target.hash ? `?h=${target.hash}` : '';
  const { body: config } = await answerOf(fetchImplementation, `https://player.vimeo.com/video/${target.id}/config${query}`, { headers: { Referer: referer }, credentials: 'include' });
  const request = config && config.request, video = config && config.video;
  if (!request || !video) return { items: [] };
  const files = request.files || {};
  let drm = !!request.drm;
  const streamOf = (format) => {
    const entry = files[format];
    const cdns = (entry && entry.cdns) || {};
    const cdn = cdns[entry && entry.default_cdn] || Object.values(cdns)[0];
    const url = cdn && webUrl(cdn.avc_url || cdn.url);
    if (url && /\/drm\//.test(url)) { drm = true; return null; }
    return url ? { url, format } : null;
  };
  const manifest = streamOf('hls') || streamOf('dash');
  const progressive = (Array.isArray(files.progressive) ? files.progressive : [])
    .filter((file) => file && webUrl(file.url))
    .map((file) => ({ url: file.url, format: 'mp4', height: number(file.height), width: number(file.width), codec: 'h264', bandwidth: number(file.bitrate) * 1000 }));
  const thumbs = video.thumbs || {};
  const largest = Object.keys(thumbs).filter((key) => /^\d+$/.test(key)).sort((first, second) => second - first)[0];
  const picture = webUrl(thumbs.base) || webUrl(thumbs[largest]) || webUrl(video.thumbnail_url);
  const subtitles = (Array.isArray(request.text_tracks) ? request.text_tracks : []).map((track) => ({
    url: absoluteUrl(track && track.url, 'https://player.vimeo.com/'), format: 'vtt', language: text(track && track.lang, 20), label: text(track && track.label, 60),
  }));
  const items = await videoRows({
    provider: 'vimeo', id: target.id, title: text(video.title), thumbnail: webUrl(video.thumbnail_url), duration: number(video.duration), live: !!video.live_event,
  }, { files: progressive, manifest, subtitles, picture }, fetchImplementation);
  return items.length || !drm ? { items } : { items: [], protected: true };
}

// ---------------------------------------------------------------------------------------------------------- Dailymotion
async function dailymotion(target, { fetch: fetchImplementation }) {
  const { body: metadata } = await answerOf(fetchImplementation, `https://www.dailymotion.com/player/metadata/video/${target.id}?app=com.dailymotion.neon`);
  if (!metadata || metadata.error || !metadata.qualities) return { items: [] };
  let manifest = null;
  const files = [];
  for (const list of Object.values(metadata.qualities)) {
    for (const media of Array.isArray(list) ? list : []) {
      const url = webUrl(media && media.url);
      if (!url || media.type === 'application/vnd.lumberjack.manifest') continue;
      if (media.type === 'application/x-mpegURL') { if (!manifest) manifest = { url, format: 'hls', ...(metadata.isOnAir ? { live: true } : {}) }; continue; }
      const size = /\/H264-(\d+)x(\d+)/.exec(url);
      if (media.type === 'video/mp4' && size) files.push({ url, format: 'mp4', width: Number(size[1]), height: Number(size[2]), codec: 'h264' });
    }
  }
  const pictures = metadata.posters || metadata.thumbnails || {};
  const largest = Object.keys(pictures).filter((key) => /^\d+$/.test(key)).sort((first, second) => second - first)[0];
  const subtitleData = metadata.subtitles && metadata.subtitles.data;
  const subtitles = Object.entries(subtitleData && !Array.isArray(subtitleData) ? subtitleData : {}).map(([language, subtitle]) => {
    const url = webUrl(subtitle && Array.isArray(subtitle.urls) ? subtitle.urls[0] : '');
    return { url, format: /\.vtt(?:[?#]|$)/.test(url) ? 'vtt' : 'srt', language: text(language, 20), label: text(subtitle && subtitle.label, 60) };
  });
  const picture = webUrl(pictures[largest]);
  const items = await videoRows({ provider: 'dailymotion', id: text(metadata.id) || target.id, title: text(metadata.title), thumbnail: picture, duration: number(metadata.duration), live: !!metadata.isOnAir },
    { files, manifest, subtitles, picture }, fetchImplementation);
  return { items };
}

// ---------------------------------------------------------------------------------------------------------- Wistia
async function wistia(target, { fetch: fetchImplementation, pageUrl }) {
  const referer = webUrl(target.referer) || webUrl(pageUrl);
  const { body } = await answerOf(fetchImplementation, `https://fast.wistia.net/embed/medias/${target.id}.json`, referer ? { headers: { Referer: referer } } : {});
  const media = body && body.media;
  if (!media || body.error) return { items: [] };
  const options = media.embed_options || media.embedOptions || {};
  const password = options.plugin && options.plugin.passwordProtectedVideo;
  if (password && String(password.on) === 'true') return { items: [] };
  const assets = (Array.isArray(media.assets) ? media.assets : []).filter((asset) => asset && webUrl(asset.url) && (asset.status === undefined || asset.status === 2));
  const files = [], audios = [];
  let manifest = null, picture = '';
  for (const asset of assets) {
    const type = text(asset.type, 60);
    if (type === 'still_image') { if (!picture) picture = asset.url.replace(/\.bin$/, '.jpg'); continue; }
    if (asset.container === 'm3u8' || asset.ext === 'm3u8') { if (!manifest) manifest = { url: asset.url, format: 'hls' }; continue; }
    if (type === 'storyboard' || type === 'original' || /description/.test(type)) continue;
    if (asset.ext === 'mp3') { audios.push({ url: asset.url, format: 'mp3', size: number(asset.size), bitrate: number(asset.bitrate) }); continue; }
    if (['mp4', 'webm'].includes(asset.ext) && number(asset.height)) {
      files.push({ url: asset.url.replace(/\.bin$/, `.${asset.ext}`), format: asset.ext, height: number(asset.height), width: number(asset.width), size: number(asset.size), bandwidth: number(asset.bitrate) * 1000, codec: text(asset.codec, 20) });
    }
  }
  // (the uploaded file itself, only when it is taller than everything made from it: it may be any container)
  const original = assets.find((asset) => asset.type === 'original' && number(asset.height) > Math.max(0, ...files.map((file) => file.height)));
  if (original) files.push({ url: original.url.replace(/\.bin$/, '.mp4'), format: 'mp4', height: number(original.height), width: number(original.width), size: number(original.size) });
  files.sort((first, second) => (first.format === 'mp4' ? 0 : 1) - (second.format === 'mp4' ? 0 : 1) || second.size - first.size);
  const subtitles = (Array.isArray(media.captions) ? media.captions : []).map((caption) => {
    const language = text(caption && caption.language, 20);
    return { url: language ? `https://fast.wistia.net/embed/captions/${target.id}.vtt?language=${encodeURIComponent(language)}` : '', format: 'vtt', language };
  });
  const items = await videoRows({ provider: 'wistia', id: target.id, title: text(media.name), thumbnail: picture, duration: Math.round(number(media.duration)) },
    { files, manifest, audios, subtitles, picture }, fetchImplementation);
  return { items };
}

// ---------------------------------------------------------------------------------------------------------- Brightcove
async function brightcovePolicyKey(fetchImplementation, { account, player, embed }) {
  const base = `https://players.brightcove.net/${account}/${player}_${embed}/`;
  const { body: config } = await answerOf(fetchImplementation, `${base}config.json`);
  const key = config && config.video_cloud && config.video_cloud.policy_key;
  if (typeof key === 'string' && key) return key;
  try {
    const response = await fetchImplementation(`${base}index.min.js`, {});
    if (!response.ok) return '';
    return (/policyKey\s*:\s*["']([^"']+)["']/.exec(await response.text()) || [])[1] || '';
  } catch {
    return '';
  }
}

async function brightcove(target, { fetch: fetchImplementation, pageUrl }) {
  const key = await brightcovePolicyKey(fetchImplementation, target);
  if (!key) return { items: [] };
  const referer = webUrl(target.referer) || webUrl(pageUrl) || `https://players.brightcove.net/${target.account}/${target.player}_${target.embed}/index.html`;
  const headers = { Referer: referer, Origin: originOf(referer) };
  const { body: video } = await answerOf(fetchImplementation, `https://edge.api.brightcove.com/playback/v1/accounts/${target.account}/videos/${encodeURIComponent(target.id)}`, {
    headers: { Accept: `application/json;pk=${key}`, ...headers },
  });
  if (!video || Array.isArray(video) || !Array.isArray(video.sources)) return { items: [] };
  const secureFirst = (first, second) => /^https:/.test(second.src) - /^https:/.test(first.src);
  const sources = video.sources.filter((source) => source && webUrl(source.src)).sort(secureFirst);
  const clear = sources.filter((source) => !source.key_systems && source.container !== 'WVM' && !/\.ism\b/.test(source.src));
  if (!clear.length) return sources.length ? { items: [], protected: true } : { items: [] };
  const typeOf = (source) => String(source.type || '').toLowerCase();
  const files = [], kept = new Set();
  for (const source of clear) {
    if (source.container !== 'MP4' || kept.has(`${source.height}:${source.size}`)) continue;
    kept.add(`${source.height}:${source.size}`);
    files.push({ url: source.src, format: 'mp4', height: number(source.height), width: number(source.width), size: number(source.size), bandwidth: number(source.avg_bitrate), codec: text(source.codec, 20).toLowerCase() });
  }
  const hls = clear.find((source) => typeOf(source) === 'application/x-mpegurl');
  const dash = clear.find((source) => typeOf(source) === 'application/dash+xml');
  const manifest = hls ? { url: hls.src, format: 'hls' } : dash ? { url: dash.src, format: 'dash' } : null;
  const tracks = (Array.isArray(video.text_tracks) ? video.text_tracks : []).filter((track) => track && ['captions', 'subtitles'].includes(track.kind));
  const subtitles = [], languages = new Set();
  for (const track of tracks.map((entry) => ({ ...entry, src: webUrl(entry.src) })).filter((entry) => entry.src).sort(secureFirst)) {
    const language = text(track.srclang, 20) || 'und';
    if (languages.has(language)) continue;
    languages.add(language);
    subtitles.push({ url: track.src, format: /\.srt(?:[?#]|$)/.test(track.src) ? 'srt' : 'vtt', language, label: text(track.label, 60) });
  }
  const posters = (Array.isArray(video.poster_sources) ? video.poster_sources : []).map((poster) => webUrl(poster && poster.src)).filter(Boolean);
  const picture = posters.find((poster) => /^https:/.test(poster)) || webUrl(video.poster);
  const items = await videoRows({ provider: 'brightcove', id: text(video.id) || target.id, title: text(video.name), thumbnail: picture, duration: Math.round(number(video.duration) / 1000), headers },
    { files, manifest: manifest && { ...manifest, headers }, subtitles, picture }, fetchImplementation);
  return { items };
}

// ---------------------------------------------------------------------------------------------------------- JW Player
async function jwplayer(target, { fetch: fetchImplementation }) {
  const { body } = await answerOf(fetchImplementation, `https://cdn.jwplayer.com/v2/media/${target.id}`);
  const entry = body && Array.isArray(body.playlist) ? body.playlist[0] : null;
  if (!entry || !Array.isArray(entry.sources)) return { items: [] };
  const sources = entry.sources.filter((source) => source && webUrl(source.file));
  const clear = sources.filter((source) => !source.drm);
  if (!clear.length) return sources.length ? { items: [], protected: true } : { items: [] };
  const files = [], audios = [];
  let manifest = null;
  for (const source of clear) {
    const type = String(source.type || '').toLowerCase();
    if (type === 'application/vnd.apple.mpegurl') { if (!manifest) manifest = { url: source.file, format: 'hls' }; continue; }
    if (type === 'application/dash+xml') { if (!manifest) manifest = { url: source.file, format: 'dash' }; continue; }
    if (['video/mp4', 'video/webm'].includes(type) && number(source.height)) {
      files.push({ url: source.file, format: type.slice(6), height: number(source.height), width: number(source.width), size: number(source.filesize), bandwidth: number(source.bitrate) });
    } else if (['audio/mp3', 'audio/mpeg', 'audio/mp4'].includes(type)) {
      audios.push({ url: source.file, format: type === 'audio/mp4' ? 'm4a' : 'mp3', size: number(source.filesize), bitrate: number(source.bitrate) / 1000 });
    }
  }
  files.sort((first, second) => (first.format === 'mp4' ? 0 : 1) - (second.format === 'mp4' ? 0 : 1) || second.size - first.size);
  const subtitles = (Array.isArray(entry.tracks) ? entry.tracks : [])
    .filter((track) => track && ['captions', 'subtitles'].includes(track.kind) && /\.(?:vtt|srt)(?:[?#]|$)/.test(track.file || ''))
    .map((track, index) => {
      const label = text(track.label, 60);
      return { url: webUrl(track.file), format: /\.srt(?:[?#]|$)/.test(track.file) ? 'srt' : 'vtt', language: text(track.language, 20) || label || String(index), label };
    });
  const images = (Array.isArray(entry.images) ? entry.images : []).filter((image) => image && webUrl(image.src) && /^image\/(?:jpeg|png)/.test(image.type || 'image/jpeg'));
  const picture = (images.sort((first, second) => number(second.width) - number(first.width))[0] || {}).src || webUrl(entry.image);
  const items = await videoRows({ provider: 'jwplayer', id: target.id, title: text(entry.title), thumbnail: webUrl(entry.image) || picture, duration: Math.round(number(entry.duration)) },
    { files, manifest, audios, subtitles, picture }, fetchImplementation);
  return { items };
}

// ---------------------------------------------------------------------------------------------------------- Kaltura
async function kaltura(target, { fetch: fetchImplementation, pageUrl }) {
  const service = /^https:\/\/[\w.-]+\.kaltura\.com$/.test(target.service || '') ? target.service : KALTURA_SERVICE;
  const session = { ks: '{1:result:ks}' };
  const body = {
    apiVersion: '3.3.0', clientTag: 'html5:v3.1.0', format: 1, ks: '', partnerId: target.partner,
    1: { expiry: 86400, service: 'session', action: 'startWidgetSession', widgetId: `_${target.partner}` },
    2: { ...session, action: 'list', service: 'baseentry', filter: { redirectFromEntryId: target.id }, responseProfile: { type: 1, fields: 'dataUrl,duration,id,name,thumbnailUrl' } },
    3: { ...session, action: 'getbyentryid', service: 'flavorAsset', entryId: target.id },
    4: { ...session, action: 'list', service: 'caption_captionasset', 'filter:entryIdEqual': target.id },
  };
  const { body: answers } = await answerOf(fetchImplementation, `${service}/api_v3/service/multirequest`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  if (!Array.isArray(answers)) return { items: [] };
  const entry = answers[1] && Array.isArray(answers[1].objects) ? answers[1].objects[0] : null;
  const flavors = Array.isArray(answers[2]) ? answers[2] : [];
  if (!entry) return { items: [] };
  const id = text(entry.id) || target.id;
  const dataUrl = webUrl(entry.dataUrl) || `${service}/p/${target.partner}/sp/${target.partner}00/playManifest/entryId/${id}/format/url/protocol/https`;
  // (a player that only plays on its own site says so: its origin goes with every address, as the player sends it)
  const referer = webUrl(target.referer) || webUrl(pageUrl);
  const signed = (url) => `${url}${target.ks ? `/ks/${target.ks}` : ''}${referer ? `?referrer=${btoa(originOf(referer))}` : ''}`;
  const ready = flavors.filter((flavor) => flavor && flavor.id && flavor.status === 2 && flavor.fileExt !== 'chun');
  const clear = ready.filter((flavor) => flavor.fileExt !== 'wvm');
  if (ready.length && !clear.length) return { items: [], protected: true };
  const files = [], audios = [];
  for (const flavor of clear.sort((first, second) => (first.isOriginal === true) - (second.isOriginal === true) || number(second.bitrate) - number(first.bitrate))) {
    const extension = text(flavor.fileExt, 8).toLowerCase() || (flavor.containerFormat === 'qt' ? 'mov' : 'mp4');
    const url = signed(`${dataUrl}/flavorId/${flavor.id}`);
    if (number(flavor.height)) {
      files.push({ url, format: extension === 'm4v' ? 'mp4' : extension, height: number(flavor.height), width: number(flavor.width), size: number(flavor.size) * 1024, bandwidth: number(flavor.bitrate) * 1000, codec: /avc1|h264/i.test(flavor.videoCodecId || '') ? 'h264' : '' });
    } else if (['mp3', 'm4a', 'aac'].includes(extension)) {
      audios.push({ url, format: extension, size: number(flavor.size) * 1024, bitrate: number(flavor.bitrate) });
    }
  }
  const manifest = /\/playManifest\//.test(dataUrl) ? { url: signed(dataUrl.replace('/format/url/', '/format/applehttp/')), format: 'hls' } : null;
  const captions = answers[3] && Array.isArray(answers[3].objects) ? answers[3].objects : [];
  const subtitles = captions.filter((caption) => caption && caption.id && caption.status === 2 && KALTURA_CAPTION_FORMATS[Number(caption.format)]).map((caption) => ({
    url: `${service}/api_v3/service/caption_captionasset/action/serve/captionAssetId/${caption.id}`, format: KALTURA_CAPTION_FORMATS[Number(caption.format)],
    language: text(caption.languageCode || caption.language, 20), label: text(caption.label || caption.language, 60),
  }));
  const picture = webUrl(entry.thumbnailUrl);
  const items = await videoRows({ provider: 'kaltura', id, title: text(entry.name), thumbnail: picture, duration: number(entry.duration) },
    { files, manifest, audios, subtitles, picture }, fetchImplementation);
  return { items };
}

// ---------------------------------------------------------------------------------------------------------- Vidyard
async function vidyard(target, { fetch: fetchImplementation }) {
  const headers = { Referer: 'https://play.vidyard.com/' };
  const { body } = await answerOf(fetchImplementation, `https://play.vidyard.com/player/${target.id}.json`, { headers });
  const chapters = body && body.payload && Array.isArray(body.payload.chapters) ? body.payload.chapters : [];
  const items = [];
  for (const chapter of chapters.slice(0, CHAPTERS_MAX)) {
    if (!chapter || !chapter.sources) continue;
    const mp4 = Array.isArray(chapter.sources.mp4) ? chapter.sources.mp4 : [];
    const hls = Array.isArray(chapter.sources.hls) ? chapter.sources.hls : [];
    const files = mp4.map((source) => ({ url: webUrl(source && source.url), format: 'mp4', height: number((/^(\d+)p$/.exec(source && source.profile) || [])[1]) }));
    const master = hls.find((source) => source && source.profile === 'auto' && webUrl(source.url));
    const thumbnails = chapter.thumbnailUrls || {};
    const subtitles = (Array.isArray(chapter.captions) ? chapter.captions : []).map((caption) => ({
      url: webUrl(caption && caption.vttUrl), format: 'vtt', language: text(caption && caption.language, 20) || 'und', label: text(caption && caption.name, 60),
    }));
    const picture = webUrl(thumbnails.normal) || webUrl(thumbnails.small);
    items.push(...await videoRows({
      provider: 'vidyard', id: text(chapter.facadeUuid) || target.id, title: text(chapter.name), thumbnail: picture,
      duration: Math.round(number(chapter.milliseconds) / 1000) || number(chapter.seconds), headers,
    }, { files, manifest: master && { url: master.url, format: 'hls', headers }, subtitles, picture }, fetchImplementation));
  }
  return { items };
}

// ---------------------------------------------------------------------------------------------------------- Streamable
async function streamable(target, { fetch: fetchImplementation }) {
  const { body: video } = await answerOf(fetchImplementation, `https://ajax.streamable.com/videos/${target.id}`);
  if (!video || video.status !== 2 || !video.files) return { items: [] };
  const files = Object.values(video.files).filter((file) => file && file.url && number(file.height)).map((file) => ({
    url: absoluteUrl(file.url), format: 'mp4', height: number(file.height), width: number(file.width), size: number(file.size), bandwidth: number(file.bitrate),
    codec: text(file.input_metadata && file.input_metadata.video_codec_name, 20),
  }));
  files.sort((first, second) => second.size - first.size);
  const picture = absoluteUrl(video.thumbnail_url);
  const items = await videoRows({ provider: 'streamable', id: target.id, title: text(video.title), thumbnail: picture, duration: Math.round(number(video.duration)) },
    { files, picture }, fetchImplementation);
  return { items };
}

// ---------------------------------------------------------------------------------------------------------- Loom
async function loom(target, { fetch: fetchImplementation }) {
  const query = 'query GetVideoSSR($videoId: ID!, $password: String) { getVideo(id: $videoId, password: $password) { __typename ... on RegularUserVideo { id name video_properties { duration height width } } } }';
  const { body: graph } = await answerOf(fetchImplementation, 'https://www.loom.com/graphql', {
    method: 'POST', credentials: 'include',
    headers: {
      Accept: 'application/json', 'Content-Type': 'application/json', 'x-loom-request-source': `loom_web_${LOOM_VERSION}`, 'apollographql-client-name': 'web',
      'apollographql-client-version': LOOM_VERSION, 'graphql-operation-name': 'GetVideoSSR', Origin: 'https://www.loom.com',
    },
    body: JSON.stringify({ operationName: 'GetVideoSSR', variables: { videoId: target.id, password: null }, query }),
  });
  const video = graph && graph.data && graph.data.getVideo;
  if (video && video.__typename === 'VideoPasswordMissingOrIncorrect') return { items: [] };
  const properties = (video && video.video_properties) || {};
  const files = [];
  let manifest = null;
  for (const endpoint of ['transcoded-url', 'raw-url']) {
    const { body } = await answerOf(fetchImplementation, `https://www.loom.com/api/campaigns/sessions/${target.id}/${endpoint}`, {
      method: 'POST', credentials: 'include', headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ anonID: crypto.randomUUID(), deviceID: null, force_original: false, password: null }),
    });
    const url = webUrl(body && body.url);
    let path = '';
    try { path = new URL(url).pathname; } catch { continue; }
    if (/\.mp4$/.test(path)) files.push({ url, format: 'mp4', height: number(properties.height), width: number(properties.width) });
    else if (!manifest && /\.m3u8$/.test(path)) manifest = { url: url.replace('-split.m3u8', '.m3u8'), format: 'hls' };
    else if (!manifest && /\.mpd$/.test(path)) manifest = { url, format: 'dash' };
  }
  const items = await videoRows({ provider: 'loom', id: target.id, title: text(video && video.name), duration: Math.round(number(properties.duration)) },
    { files, manifest }, fetchImplementation);
  return { items };
}

// ---------------------------------------------------------------------------------------------------------- Twitch clips
async function twitch(target, { fetch: fetchImplementation }) {
  const ask = (body) => answerOf(fetchImplementation, 'https://gql.twitch.tv/gql', {
    method: 'POST', headers: { 'Client-ID': TWITCH_CLIENT_ID, 'Content-Type': 'text/plain;charset=UTF-8' }, body: JSON.stringify(body),
  });
  const { body: persisted } = await ask([{ operationName: 'ShareClipRenderStatus', variables: { slug: target.id }, extensions: { persistedQuery: { version: 1, sha256Hash: TWITCH_CLIP_HASH } } }]);
  let clip = Array.isArray(persisted) && persisted[0] && persisted[0].data && persisted[0].data.clip;
  if (!clip || !clip.playbackAccessToken) {
    // (the persisted query's hash changes with Twitch's player: the same question, written out)
    const query = `query { clip(slug: ${JSON.stringify(target.id)}) { id title durationSeconds thumbnailURL playbackAccessToken(params: { platform: "web", playerBackend: "mediaplayer", playerType: "site" }) { signature value } videoQualities { frameRate quality sourceURL } } }`;
    const { body: plain } = await ask({ query });
    clip = plain && plain.data && plain.data.clip;
  }
  const token = clip && clip.playbackAccessToken;
  if (!token || !token.signature || !token.value) return { items: [] };
  const landscape = (Array.isArray(clip.assets) ? clip.assets : []).find((asset) => asset && Array.isArray(asset.videoQualities) && number(asset.aspectRatio) >= 1);
  const qualities = (landscape && landscape.videoQualities) || (Array.isArray(clip.videoQualities) ? clip.videoQualities : []);
  const files = qualities.filter((quality) => quality && webUrl(quality.sourceURL)).map((quality) => ({
    url: `${quality.sourceURL}${quality.sourceURL.includes('?') ? '&' : '?'}sig=${encodeURIComponent(token.signature)}&token=${encodeURIComponent(token.value)}`,
    format: 'mp4', height: number(quality.height) || number(quality.quality), width: number(quality.width), codec: 'h264',
  }));
  const picture = webUrl((landscape && landscape.thumbnailURL) || clip.thumbnailURL);
  const items = await videoRows({ provider: 'twitch', id: target.id, title: text(clip.title), thumbnail: picture, duration: number(clip.durationSeconds) },
    { files, picture }, fetchImplementation);
  return { items };
}

// ---------------------------------------------------------------------------------------------------------- Rutube
async function rutube(target, { fetch: fetchImplementation }) {
  const key = target.key ? `&p=${encodeURIComponent(target.key)}` : '';
  const { body: options } = await answerOf(fetchImplementation, `https://rutube.ru/api/play/options/${target.id}/?format=json${key}`);
  if (!options || typeof options !== 'object' || options.detail) return { items: [] };
  if (options.drm_token) return { items: [], protected: true };
  const balancer = options.video_balancer || {};
  const live = (((options.live_streams || {}).hls || [])[0] || {}).url;
  const manifest = webUrl(balancer.m3u8 || balancer.default) ? { url: balancer.m3u8 || balancer.default, format: 'hls' } : webUrl(live) ? { url: live, format: 'hls', live: true } : null;
  const subtitles = (Array.isArray(options.captions) ? options.captions : []).map((caption) => ({
    url: webUrl(caption && caption.file), format: /\.srt(?:[?#]|$)/.test((caption && caption.file) || '') ? 'srt' : 'vtt', language: text(caption && caption.code, 20) || 'ru', label: text(caption && caption.langTitle, 60),
  }));
  const picture = webUrl(options.thumbnail_url);
  const items = await videoRows({
    provider: 'rutube', id: text(options.effective_video) || target.id, title: text(options.title), thumbnail: picture, duration: Math.round(number(options.duration) / 1000), live: !!(manifest && manifest.live),
  }, { manifest, subtitles, picture }, fetchImplementation);
  return { items };
}

// ---------------------------------------------------------------------------------------------------------- other players
function player(target) {
  const url = webUrl(target.url);
  const media = url && mediaOf('', url);
  const format = target.format || (media && media.format);
  if (!url || !format) return { items: [] };
  const referer = webUrl(target.referer);
  const kind = target.kind === 'audio' ? 'audio' : 'video';
  const height = number(target.height);
  return {
    items: [{
      key: `player:${target.id || hashOf(url)}`, provider: 'player', kind, url, format, ...(text(target.title) ? { title: text(target.title) } : {}),
      ...(webUrl(target.thumbnail) ? { thumbnail: target.thumbnail } : {}), duration: number(target.duration), height, width: number(target.width),
      ...(text(target.quality, 30) || height ? { quality: text(target.quality, 30) || `${height}p` } : {}), ...(referer ? { headers: { Referer: referer } } : {}), sources: ['site'],
    }],
  };
}

const RESOLVERS = Object.freeze({ vimeo, dailymotion, wistia, brightcove, jwplayer, kaltura, vidyard, streamable, loom, twitch, rutube });

/** One target's rows: { items, protected? }. Never throws. */
export async function resolveTarget(target, { fetch, pageUrl } = {}) {
  try {
    if (!target || typeof target !== 'object') return { items: [] };
    if (target.provider === 'player') return player(target);
    const resolve = Object.hasOwn(RESOLVERS, target.provider) ? RESOLVERS[target.provider] : null;
    if (!resolve || typeof fetch !== 'function') return { items: [] };
    return (await resolve(target, { fetch, pageUrl })) || { items: [] };
  } catch {
    return { items: [] };
  }
}
