// Video hosts and players, wherever they are (their own site, or embedded in any page), for the media downloader
// (utils/media-sites.js), read the way yt-dlp's extractors (and its generic one) read them:
//   - from their APIs: Vimeo, Dailymotion, Wistia, Brightcove, JW Player (media, JW Platform playlists, JSON / RSS feeds),
//     Kaltura, Vidyard, Streamable, Loom, Twitch clips, Rutube, Mux, Cloudflare Stream, Bunny Stream and api.video;
//   - from what the page says (pageHints): the players' own objects (JW Player playlists and configs, Video.js, Plyr,
//     THEOplayer, Bitmovin, Shaka, hls.js, dash.js, Clappr, Flowplayer, MediaElement, ArtPlayer, DPlayer, xgplayer, the
//     YouTube iframe API), their markup (<video>/<audio>/<video-js> sources and <track>s, data-setup / data-plyr-* /
//     data-flowplayer-config / data-sources JSON, data-hls-url and the like, Vidstack <media-player>, <mux-player>,
//     <hls-video>, Cloudflare's <stream>, flashvars), JW Player setups and media addresses in the page's inline scripts,
//     JSON-LD VideoObject / AudioObject, every og:video / og:audio, twitter:player.
//   - every progressive file is a row of its quality (others of the same height are its versions); the HLS / DASH master is
//     one more row when there is nothing else or when it goes higher than the files; subtitles and the picture are rows too;
//   - DRM sources are left out: a video that has only those is { items: [], protected: true }.
// `fetch` is passed in (the background's own; the tests give a fake one). No chrome.*.

const TARGETS_MAX = 20;
const CHAPTERS_MAX = 20;
const PLAYLIST_MAX = 20;
const HLS_SUBTITLES_MAX = 5;
const MANIFEST_TEXT_MAX = 2 * 1024 * 1024;
const JWT = /^[\w-]+\.[\w-]+\.[\w-]+$/;
const HLS_DRM = /#EXT-X-(?:SESSION-)?KEY:METHOD=SAMPLE-AES/;
const CLOUDFLARE_HOST = /^(?:customer-[a-z0-9]+\.cloudflarestream\.com|cloudflarestream\.com|videodelivery\.net|bytehighway\.net)$/;
const TWITCH_CLIENT_ID = 'ue6666qo983tsx6so1t0vnawi233wa';
const TWITCH_CLIP_HASH = '2db6a3b20eabf510bd3cf465ae2408834b59eb6b8af89ca73ab1486cacecfb63';
const LOOM_VERSION = '45a5bd4';
const KALTURA_SERVICE = 'https://cdnapisec.kaltura.com';
const KALTURA_CAPTION_FORMATS = Object.freeze({ 1: 'srt', 3: 'vtt' });
const MIME_FORMATS = Object.freeze({
  'application/x-mpegurl': 'hls', 'application/vnd.apple.mpegurl': 'hls', 'application/mpegurl': 'hls', 'audio/mpegurl': 'hls', 'audio/x-mpegurl': 'hls',
  hls: 'hls', m3u8: 'hls', 'application/dash+xml': 'dash', dash: 'dash', mpd: 'dash', 'video/mp4': 'mp4', 'video/x-m4v': 'mp4', mp4: 'mp4',
  'video/webm': 'webm', webm: 'webm', 'video/ogg': 'ogv', 'video/quicktime': 'mov', 'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/mp4': 'm4a',
  'audio/aac': 'aac', 'audio/ogg': 'ogg', 'audio/webm': 'webm', 'audio/flac': 'flac', 'audio/wav': 'wav', mp3: 'mp3', m4a: 'm4a', aac: 'aac',
  ogg: 'ogg', opus: 'opus', flac: 'flac', wav: 'wav',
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
  const NOT_MEDIA = /\.(?:jpe?g|png|gif|webp|avif|svg|ico|bmp|js|mjs|css|html?|php|aspx?|jsp|json|xml|txt|vtt|srt|swf|woff2?|ttf)$/i;
  const MEDIA_LINK = /\.(?:m3u8|mpd|mp4|m4v|webm|mov|ogv|mp3|m4a|aac|ogg|oga|opus|flac|wav)(?:[?#]|$)/i;
  const source = (value, details) => {
    const url = typeof value === 'string' ? absolute(value) : '';
    if (url && ((details && details.mime) || !NOT_MEDIA.test(new URL(url).pathname))) add({ provider: 'player', url, ...details });
  };
  const embed = (value) => {
    const url = typeof value === 'string' ? absolute(value) : '';
    if (url) add({ provider: 'embed', url });
  };
  const attribute = (element, name) => element.getAttribute(name) || '';
  const pageTitle = textOf(document.title);
  /** A height from a quality's name: "720p", "1080p60", "HD 720", "1280x720", "4K". */
  const heightOf = (value) => {
    const label = typeof value === 'number' ? String(value) : textOf(value);
    if (/^4k\b/i.test(label)) return 2160;
    const match = /(\d{3,4})p(?![a-z])/i.exec(label) || /\d{3,4}x(\d{3,4})/.exec(label) || /(?:^|\D)(\d{3,4})$/.exec(label);
    return match ? Number(match[1]) : 0;
  };
  const mimeOf = (value) => {
    const type = textOf(value).slice(0, 100);
    return /^(?:(?:video|audio)\/|application\/(?:x-mpegurl|vnd\.apple\.mpegurl|mpegurl|dash\+xml)|(?:hls|dash|m3u8|mpd|mp4|webm)$)/i.test(type) ? type : '';
  };
  const stringOf = (...values) => values.find((value) => typeof value === 'string' && value.trim()) || '';
  const labelOf = (entry) => {
    for (const key of ['label', 'html', 'name', 'definition', 'quality', 'res', 'size']) {
      const value = entry[key];
      if ((typeof value === 'string' && value.trim()) || (typeof value === 'number' && value > 0 && value < 10000)) return String(value).trim().slice(0, 30);
    }
    return '';
  };
  /** A captions / subtitles track ({ kind, src | file | url, srclang | language, label }) as a hint. */
  const subtitle = (track, title) => {
    if (!track || typeof track !== 'object') return;
    const kind = textOf(track.kind).toLowerCase();
    if (kind && !['captions', 'subtitles'].includes(kind)) return;
    const url = absolute(stringOf(track.src, track.file, track.url));
    if (!url) return;
    const language = textOf(stringOf(track.srclang, track.language, track.lang)).slice(0, 20);
    const label = textOf(stringOf(track.label, track.name, track.html)).slice(0, 60);
    const mime = textOf(track.type).slice(0, 60);
    add({ provider: 'player', kind: 'subtitle', url, title: title || pageTitle, ...(mime ? { mime } : {}), ...(language ? { language } : {}), ...(label ? { label } : {}) });
  };
  /** Any player's description of what it plays: a link, a list, or { src | file | url | source, type, label, sources, hls, dash, … }. */
  const readMedia = (value, details = {}, depth = 0) => {
    if (!value || depth > 4) return;
    if (typeof value === 'string') { if (details.mime || MEDIA_LINK.test(value)) source(value, details); return; }
    if (Array.isArray(value)) { for (const entry of value.slice(0, 20)) readMedia(entry, details, depth + 1); return; }
    if (typeof value !== 'object' || value.nodeType || value === window) return;
    if (value.drm || value.contentProtection || value.keySystems || value.key_systems) return;
    const title = textOf(value.title) || textOf(value.metadata && value.metadata.title) || details.title || pageTitle;
    const thumbnail = absolute(stringOf(value.poster, value.image, value.pic, value.thumbnail)) || details.thumbnail || '';
    const own = { title, ...(thumbnail ? { thumbnail } : {}) };
    const label = labelOf(value);
    // (a player's own options give the player's height, not the video's)
    const height = heightOf(label) || (depth ? Number(value.height) || 0 : 0);
    const file = { ...own, mime: mimeOf(stringOf(value.type, value.mimeType, value.mime)) || details.mime || '', ...(label ? { quality: label } : {}), ...(height ? { height } : {}) };
    for (const key of ['src', 'file', 'url', 'source', 'contentUrl']) readMedia(value[key], typeof value[key] === 'string' ? file : own, depth + 1);
    if (typeof value.hls === 'string') readMedia(value.hls, { ...own, mime: 'application/x-mpegURL' }, depth + 1);
    if (typeof value.dash === 'string') readMedia(value.dash, { ...own, mime: 'application/dash+xml' }, depth + 1);
    for (const key of ['sources', 'playlist', 'quality', 'qualities', 'progressive', 'video', 'clip', 'list', 'items']) {
      if (value[key] && typeof value[key] === 'object') readMedia(value[key], own, depth + 1);
    }
    for (const key of ['tracks', 'textTracks', 'subtitleTracks', 'subtitles', 'subtitle', 'captions']) {
      if (value[key] && typeof value[key] === 'object') for (const track of [].concat(value[key]).slice(0, 10)) subtitle(track, title);
    }
  };
  /** A brace / bracket block of code starting at `start` (strings respected), or ''. */
  const block = (code, start) => {
    let depth = 0, quote = '';
    for (let i = start; i < code.length && i < start + 100000; i++) {
      const character = code[i];
      if (quote) { if (character === '\\') i++; else if (character === quote) quote = ''; continue; }
      if (character === '"' || character === "'" || character === '`') quote = character;
      else if (character === '{' || character === '[') depth++;
      else if ((character === '}' || character === ']') && !--depth) return code.slice(start, i + 1);
    }
    return '';
  };
  /** A JavaScript object literal of plain values as an object (JSON, or keys unquoted, strings in ' quotes, trailing commas), or null. */
  const objectOf = (code) => {
    try { return JSON.parse(code); } catch {}
    const word = /[A-Za-z_$][\w$]*/y;
    let output = '';
    for (let i = 0; i < code.length; i++) {
      const character = code[i];
      if (character === '"' || character === "'" || character === '`') {
        let value = '', j = i + 1;
        for (; j < code.length && code[j] !== character; j++) {
          if (code[j] !== '\\') { value += code[j]; continue; }
          const next = code[++j];
          if (next === 'u') { value += String.fromCharCode(parseInt(code.slice(j + 1, j + 5), 16) || 0); j += 4; } else value += next === 'n' ? '\n' : next === 't' ? '\t' : next;
        }
        if (character === '`' && value.includes('${')) return null;
        output += JSON.stringify(value);
        i = j;
      } else if (character === '/' && code[i + 1] === '/') {
        const end = code.indexOf('\n', i);
        i = end < 0 ? code.length : end;
      } else if (character === '/' && code[i + 1] === '*') {
        const end = code.indexOf('*/', i + 2);
        i = end < 0 ? code.length : end + 1;
      } else if (/[A-Za-z_$]/.test(character)) {
        word.lastIndex = i;
        const [name] = word.exec(code);
        i += name.length - 1;
        output += /^\s*:/.test(code.slice(i + 1, i + 40)) ? JSON.stringify(name) : ['true', 'false', 'null'].includes(name) ? name : 'null';
      } else if (!(character === ',' && /^\s*[}\]]/.test(code.slice(i + 1, i + 200)))) output += character;
    }
    try { return JSON.parse(output); } catch { return null; }
  };
  const jwFeed = (value) => {
    const url = typeof value === 'string' ? absolute(value) : '';
    if (url) add({ provider: 'jwplayer', url });
  };
  /** One JW Player playlist entry: a JW Platform media (its id) or its own files, each quality a hint, its captions too. */
  const jwEntry = (entry) => {
    if (!entry || typeof entry !== 'object') return;
    const files = Array.isArray(entry.sources) ? entry.sources : entry.file ? [{ file: entry.file, type: entry.type, label: entry.label }] : [];
    if (/^[a-zA-Z0-9]{8}$/.test(entry.mediaid || '')) {
      add({ provider: 'jwplayer', id: entry.mediaid });
      if (files.every((file) => !file || /^(?:https?:)?\/\/(?:content\.jwplatform|cdn\.jwplayer|[\w-]+\.jwpsrv)\.com\//.test(stringOf(file.file)))) return;
    }
    const thumbnail = absolute(stringOf(entry.image));
    const title = textOf(entry.title) || pageTitle;
    for (const file of files.slice(0, 10)) {
      if (!file || file.drm) continue;
      const label = textOf(typeof file.label === 'number' ? String(file.label) : file.label).slice(0, 30);
      source(file.file, { mime: textOf(file.type), title, quality: label, height: Number(file.height) || heightOf(label), ...(thumbnail ? { thumbnail } : {}) });
    }
    for (const track of [].concat(entry.tracks || entry.captions || []).slice(0, 10)) subtitle(track && { ...track, kind: track.kind || 'captions' }, title);
  };
  /** A JW Player setup (getConfig(), or the object given to setup()): its playlist (a list, or the address of a feed) or itself. */
  const readJw = (config) => {
    if (!config || typeof config !== 'object') return;
    if (typeof config.playlist === 'string') jwFeed(config.playlist);
    for (const entry of (Array.isArray(config.playlist) ? config.playlist : [config]).slice(0, 20)) jwEntry(entry);
  };
  const readVideojs = (player) => {
    const information = player.bcinfo, media = player.mediainfo;
    if (information && information.accountId && media && media.id) {
      add({ provider: 'brightcove', account: String(information.accountId), player: String(information.playerId || 'default'), embed: String(information.embedId || 'default'), id: String(media.id) });
      return;
    }
    const thumbnail = absolute(typeof player.poster === 'function' ? player.poster() : '');
    const title = textOf(media && media.name) || pageTitle;
    const details = { title, ...(thumbnail ? { thumbnail } : {}) };
    for (const entry of (typeof player.currentSources === 'function' ? player.currentSources() || [] : []).slice(0, 10)) {
      if (entry) source(entry.src, { mime: textOf(entry.type), ...details });
    }
    for (const name of ['currentSrc', 'src']) {
      attempt(() => {
        const value = typeof player[name] === 'function' ? player[name]() : '';
        if (typeof value === 'string' && value) source(value, { mime: textOf(typeof player.currentType === 'function' ? player.currentType() : ''), ...details });
      });
    }
    attempt(() => {
      const levels = typeof player.qualityLevels === 'function' ? player.qualityLevels() : null;
      for (let i = 0; levels && i < Math.min(Number(levels.length) || 0, 20); i++) readMedia(levels[i], details, 1);
    });
    attempt(() => {
      const tracks = typeof player.remoteTextTracks === 'function' ? player.remoteTextTracks() : null;
      for (let i = 0; tracks && i < Math.min(Number(tracks.length) || 0, 10); i++) {
        const track = tracks[i];
        if (track) subtitle({ kind: track.kind, src: track.src, srclang: track.language || track.srclang, label: track.label }, title);
      }
    });
  };
  const readJwplayer = (player) => {
    const playlist = typeof player.getPlaylist === 'function' ? player.getPlaylist() : null;
    if (Array.isArray(playlist) && playlist.length) { for (const entry of playlist.slice(0, 20)) jwEntry(entry); return; }
    if (typeof player.getConfig === 'function') readJw(player.getConfig());
  };
  const seen = new Set();
  /** Any player object: what it is playing, or set up to play. */
  const readPlayer = (player) => {
    if (!player || typeof player !== 'object' || seen.has(player) || seen.size > 500 || player.nodeType || player.window === player) return;
    seen.add(player);
    const call = (name, owner = player) => { try { return typeof owner[name] === 'function' ? owner[name]() : undefined; } catch { return undefined; } };
    const details = { title: pageTitle };
    if (typeof player.currentSources === 'function' || typeof player.currentSrc === 'function') { readVideojs(player); return; }
    if (typeof player.getPlaylist === 'function') { readJwplayer(player); return; }
    // (hls.js, dash.js, Shaka, Bitmovin, MediaElement, the YouTube iframe API)
    if (typeof player.loadSource === 'function' && typeof player.url === 'string') readMedia(player.url, { ...details, mime: 'application/x-mpegURL' });
    if (typeof player.attachSource === 'function') {
      const value = call('getSource');
      if (typeof value === 'string') readMedia(value, { ...details, mime: 'application/dash+xml' });
    } else if (typeof player.getSource === 'function') readMedia(call('getSource'), details);
    if (typeof player.getAssetUri === 'function') {
      const drm = call('drmInfo');
      if (!drm || !drm.keySystem) readMedia(call('getAssetUri'), details);
    }
    if (typeof player.getConfig === 'function') readMedia((call('getConfig') || {}).source, details);
    if (player.media && typeof player.media.getSrc === 'function') source(call('getSrc', player.media), details);
    if (typeof player.getVideoUrl === 'function') embed(call('getVideoUrl'));
    // (Clappr, ArtPlayer, DPlayer, xgplayer, Flowplayer: their options; THEOplayer, Plyr: their source)
    for (const key of ['options', 'option', 'config', 'opts', 'conf']) if (player[key] && typeof player[key] === 'object') readMedia(player[key], details);
    if (player.source) readMedia(player.source, details);
    if (player.video && typeof player.video === 'object') readMedia(player.video, details);
  };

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

  attempt(() => {
    for (const element of [...document.querySelectorAll('script[src*="jwplatform.com/players/"], script[src*="cdn.jwplayer.com/players/"]')].slice(0, 20)) embed(attribute(element, 'src'));
  });
  attempt(() => {
    for (const element of [...document.querySelectorAll('[data-plyr-provider][data-plyr-embed-id]')].slice(0, 20)) {
      const provider = attribute(element, 'data-plyr-provider').toLowerCase(), id = attribute(element, 'data-plyr-embed-id').trim();
      if (/^https?:\/\//.test(id)) embed(id);
      else if (provider === 'youtube' && /^[\w-]{11}$/.test(id)) embed(`https://www.youtube.com/embed/${id}`);
      else if (provider === 'vimeo' && /^\d+$/.test(id)) embed(`https://player.vimeo.com/video/${id}`);
    }
  });
  attempt(() => {
    for (const element of [...document.querySelectorAll('stream[src]')].slice(0, 10)) add({ provider: 'cloudflare', id: attribute(element, 'src').trim(), title: textOf(attribute(element, 'title')) || pageTitle });
  });
  // The players' custom elements: <mux-player>, <media-player> (Vidstack), <hls-video>, <dash-video>, <youtube-video>, …
  attempt(() => {
    const elements = [...document.querySelectorAll('[src], [playback-id]')].filter((element) => element.localName.includes('-')).slice(0, 20);
    for (const element of elements) {
      attempt(() => {
        const tag = element.localName, link = attribute(element, 'src').trim();
        const title = textOf(attribute(element, 'metadata-video-title') || attribute(element, 'title')) || pageTitle;
        const thumbnail = absolute(attribute(element, 'poster'));
        const details = { title, ...(thumbnail ? { thumbnail } : {}) };
        const playback = attribute(element, 'playback-id').trim();
        if (playback) {
          const [id, query = ''] = playback.split('?');
          const token = attribute(element, 'playback-token') || new URLSearchParams(query).get('token') || '';
          const thumbnailToken = attribute(element, 'thumbnail-token');
          add({ provider: 'mux', id, title, ...(token ? { token } : {}), ...(thumbnailToken ? { thumbnailToken } : {}), ...(attribute(element, 'drm-token') ? { drm: true } : {}) });
        } else if (/^[[{]/.test(link)) readMedia(JSON.parse(link), details);
        else if (/^youtube\/[\w-]{11}$/.test(link)) embed(`https://www.youtube.com/embed/${link.slice(8)}`);
        else if (/^vimeo\/\d+$/.test(link)) embed(`https://player.vimeo.com/video/${link.slice(6)}`);
        else if (/^https?:\/\/(?:[\w-]+\.)*(?:youtube\.com|youtu\.be|vimeo\.com|mux\.com|cloudflarestream\.com|videodelivery\.net)\//.test(link)) embed(link);
        else if (link) readMedia(link, { ...details, mime: tag === 'hls-video' ? 'application/x-mpegURL' : tag === 'dash-video' ? 'application/dash+xml' : '' });
        const state = element.state;
        if (state && typeof state === 'object') readMedia(state.source, { ...details, title: textOf(state.title) || title });
        for (const child of [...element.querySelectorAll('source')].slice(0, 10)) source(attribute(child, 'src'), { ...details, mime: textOf(attribute(child, 'type')) });
        for (const track of [...element.querySelectorAll('track')].slice(0, 10)) {
          subtitle({ kind: attribute(track, 'kind') || 'subtitles', src: attribute(track, 'src'), srclang: attribute(track, 'srclang'), label: attribute(track, 'label'), type: attribute(track, 'type') }, title);
        }
      });
    }
  });

  // The players' own objects
  attempt(() => {
    const videojs = window.videojs;
    if (!videojs) return;
    const players = [...Object.values((typeof videojs.getPlayers === 'function' && videojs.getPlayers()) || {}), ...Object.values(videojs.players || {})];
    for (const player of [...new Set(players)].slice(0, 10)) attempt(() => readPlayer(player));
  });
  attempt(() => {
    if (typeof window.jwplayer !== 'function') return;
    for (let i = 0; i < 10; i++) {
      const player = window.jwplayer(i);
      if (!player || (typeof player.getPlaylist !== 'function' && typeof player.getConfig !== 'function')) break;
      seen.add(player);
      attempt(() => readJwplayer(player));
    }
  });
  attempt(() => {
    for (const element of [...document.querySelectorAll('.plyr, video, audio, [data-plyr-provider]')].slice(0, 30)) {
      const player = element.plyr;
      if (!player || typeof player !== 'object' || seen.has(player)) continue;
      seen.add(player);
      const link = typeof player.source === 'string' ? player.source : '';
      const title = textOf(player.config && player.config.title) || pageTitle;
      if (/^https?:\/\/(?:[\w-]+\.)*(?:youtube\.com|youtu\.be|vimeo\.com)\//.test(link)) embed(link);
      else source(link, { title });
    }
  });
  // (registries of players, then whatever else the page keeps globally: Clappr, hls.js, dash.js, Shaka, Bitmovin, DPlayer, … keep no list)
  attempt(() => {
    const registries = [
      window.THEOplayer && window.THEOplayer.players, window.Artplayer && window.Artplayer.instances, window.flowplayer && window.flowplayer.instances,
      window.mejs && window.mejs.players,
    ];
    for (const registry of registries) {
      if (registry && typeof registry === 'object') for (const player of Object.values(registry).slice(0, 10)) attempt(() => readPlayer(player));
    }
  });
  attempt(() => {
    for (const name of Object.keys(window).slice(0, 3000)) {
      if (hints.length >= 50) break;
      if (/^on|^__/.test(name)) continue;
      attempt(() => readPlayer(window[name]));
    }
  });

  attempt(() => {
    for (const video of [...document.querySelectorAll('video, audio, video-js')].slice(0, 30)) {
      attempt(() => {
        let configured = null;
        try { configured = JSON.parse(attribute(video, 'data-plyr-config') || 'null'); } catch {}
        const thumbnail = absolute(attribute(video, 'poster') || attribute(video, 'data-poster'));
        const title = textOf(attribute(video, 'title')) || textOf(configured && configured.title) || pageTitle;
        const details = { title, ...(thumbnail ? { thumbnail } : {}), ...(Number.isFinite(video.duration) && video.duration > 0 ? { duration: Math.round(video.duration) } : {}) };
        for (const value of [attribute(video, 'src'), attribute(video, 'data-src'), video.currentSrc]) if (value) source(value, details);
        for (const element of [...video.querySelectorAll('source')].slice(0, 10)) {
          const label = textOf(attribute(element, 'label') || attribute(element, 'size') || attribute(element, 'res') || attribute(element, 'data-quality') || attribute(element, 'data-res')).slice(0, 30);
          source(attribute(element, 'src') || attribute(element, 'data-src'), { ...details, mime: textOf(attribute(element, 'type')), quality: label, height: heightOf(label) });
        }
        for (const track of [...video.querySelectorAll('track')].slice(0, 10)) {
          subtitle({ kind: attribute(track, 'kind') || 'subtitles', src: attribute(track, 'src'), srclang: attribute(track, 'srclang'), label: attribute(track, 'label'), type: attribute(track, 'type') }, title);
        }
        // (a Video.js element knows its player; a Shaka UI <video> its controls)
        if (video.player && typeof video.player === 'object') readPlayer(video.player);
        const controls = video.ui && typeof video.ui.getControls === 'function' ? video.ui.getControls() : null;
        if (controls && typeof controls.getPlayer === 'function') readPlayer(controls.getPlayer());
      });
    }
  });
  attempt(() => {
    const selector = '[data-setup], [data-plyr-config], [data-flowplayer-config], .flowplayer[data-item], .flowplayer[data-clip], [data-sources], [data-video-sources]';
    for (const element of [...document.querySelectorAll(selector)].slice(0, 20)) {
      const thumbnail = absolute(attribute(element, 'poster') || attribute(element, 'data-poster'));
      const details = { title: textOf(attribute(element, 'title')) || pageTitle, ...(thumbnail ? { thumbnail } : {}) };
      for (const name of ['data-setup', 'data-plyr-config', 'data-flowplayer-config', 'data-item', 'data-clip', 'data-sources', 'data-video-sources']) {
        const value = attribute(element, name).trim();
        if (/^[[{]/.test(value)) attempt(() => readMedia(JSON.parse(value), details));
      }
    }
  });
  attempt(() => {
    const links = [
      ['data-hls-url', 'application/x-mpegURL'], ['data-dash-url', 'application/dash+xml'], ['data-mp4-url', 'video/mp4'], ['data-video-url', ''], ['data-video-src', ''],
      ['data-stream-url', ''], ['data-src', ''],
    ];
    const selector = '[data-hls-url], [data-dash-url], [data-mp4-url], [data-video-url], [data-video-src], [data-stream-url], [class*="player"][data-src], [class*="video"][data-src]';
    const elements = [...document.querySelectorAll(selector)].filter((element) => !['img', 'iframe', 'script', 'source', 'link', 'video', 'audio'].includes(element.localName));
    for (const element of elements.slice(0, 20)) {
      const thumbnail = absolute(attribute(element, 'data-poster') || attribute(element, 'poster'));
      const details = { title: textOf(attribute(element, 'data-title') || attribute(element, 'title')) || pageTitle, ...(thumbnail ? { thumbnail } : {}) };
      for (const [name, mime] of links) {
        const value = attribute(element, name).trim();
        if (!value) continue;
        if (mime || MEDIA_LINK.test(value)) source(value, { ...details, mime });
        else if (name !== 'data-src') embed(value);
      }
    }
  });
  // (Flash players: their flashvars say what they play)
  attempt(() => {
    for (const element of [...document.querySelectorAll('object, embed')].slice(0, 10)) {
      const parameters = [...element.querySelectorAll('param')].filter((parameter) => /^flashvars$/i.test(attribute(parameter, 'name'))).map((parameter) => attribute(parameter, 'value'));
      for (const value of [attribute(element, 'flashvars'), ...parameters, attribute(element, 'src').split('?')[1] || '', attribute(element, 'data').split('?')[1] || '']) {
        if (!value) continue;
        const query = new URLSearchParams(value);
        for (const name of ['file', 'src', 'video', 'video_url', 'url', 'source', 'hls']) readMedia(query.get(name) || '', { title: pageTitle, mime: name === 'hls' ? 'application/x-mpegURL' : '' });
      }
    }
  });
  attempt(() => {
    const visited = new Set();
    const visit = (value, depth) => {
      if (!value || typeof value !== 'object' || depth > 6 || visited.has(value) || visited.size > 300) return;
      visited.add(value);
      if (Array.isArray(value)) { for (const entry of value) visit(entry, depth + 1); return; }
      const types = [].concat(value['@type'] || []);
      if (types.includes('VideoObject') || types.includes('AudioObject')) {
        const thumbnail = [].concat(value.thumbnailUrl || value.thumbnail || []).map((entry) => absolute(typeof entry === 'string' ? entry : (entry && (entry.url || entry.contentUrl)) || '')).find(Boolean);
        const details = { title: textOf(value.name) || pageTitle, ...(thumbnail ? { thumbnail } : {}), ...(typeof value.duration === 'string' ? { duration: value.duration.slice(0, 40) } : {}) };
        for (const link of [].concat(value.contentUrl || []).slice(0, 10)) source(typeof link === 'string' ? link : link && link.url, { ...details, mime: textOf(value.encodingFormat) });
        for (const link of [].concat(value.embedUrl || []).slice(0, 10)) embed(link);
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
    // (each og:video / og:audio starts a group its :type, :width and :height that follow belong to)
    const groups = [];
    for (const element of [...document.querySelectorAll('meta[property^="og:video"], meta[name^="og:video"], meta[property^="og:audio"], meta[name^="og:audio"]')].slice(0, 100)) {
      const match = /^og:(video|audio)(?::(\w+))?$/i.exec(attribute(element, 'property') || attribute(element, 'name'));
      const value = attribute(element, 'content').trim();
      if (!match || !value) continue;
      const kind = match[1].toLowerCase(), field = (match[2] || 'url').toLowerCase();
      let group = groups[groups.length - 1];
      const link = field === 'url' || field === 'secure_url';
      if (!group || group.kind !== kind || (link && group[field] && group[field] !== value)) {
        if (!link) continue;
        group = { kind };
        groups.push(group);
      }
      if (!group[field]) group[field] = value;
    }
    for (const group of groups.slice(0, 10)) {
      const url = group.secure_url || group.url;
      const type = textOf(group.type);
      if (/html|flash/i.test(type) && !MEDIA_LINK.test(url)) embed(url);
      else source(url, { ...details, mime: /html|flash/i.test(type) ? '' : type, height: Number(group.height) || 0, width: Number(group.width) || 0 });
    }
    const stream = meta('twitter:player:stream');
    if (stream) source(stream, { ...details, mime: textOf(meta('twitter:player:stream:content_type')) });
    embed(meta('twitter:player'));
  });
  // The page's inline scripts: JW Player setups, then any media address a player is given
  attempt(() => {
    let found = 0;
    const types = /^(?:|text\/javascript|application\/(?:x-)?javascript|module|application\/json)$/i;
    const scripts = [...document.querySelectorAll('script:not([src])')].filter((script) => types.test(attribute(script, 'type').trim())).slice(0, 200);
    for (const script of scripts) {
      if (hints.length >= 50) break;
      const code = (script.textContent || '').slice(0, 500000);
      if (/jwplayer/i.test(code)) {
        for (const match of [...code.matchAll(/\.setup\s*\(\s*\{/g)].slice(0, 10)) {
          attempt(() => {
            const setup = block(code, match.index + match[0].length - 1);
            const config = objectOf(setup);
            if (config) { readJw(config); return; }
            // (a setup that isn't plain values: what it says of its files, its picture, its title and its feed)
            const unescape = (value) => value.replace(/\\\//g, '/');
            const valueOf = (key) => unescape((new RegExp(`["']?${key}["']?\\s*:\\s*(["'])((?:(?!\\1)[^\\\\]|\\\\.)*)\\1`).exec(setup) || [])[2] || '');
            const sources = [...setup.matchAll(/["']?file["']?\s*:\s*(["'])((?:(?!\1)[^\\]|\\.)*)\1/g)].slice(0, 20).map((entry) => ({ file: unescape(entry[2]) }));
            readJw({ sources, image: valueOf('image'), title: valueOf('title'), ...(valueOf('playlist') ? { playlist: valueOf('playlist') } : {}) });
          });
        }
      }
      if (found >= 10) continue;
      const clean = code.replace(/\\\//g, '/').replace(/\\u0026/gi, '&').replace(/\\u002f/gi, '/');
      const pattern = /https?:\/\/[^\s"'<>`\\(){}|^?#]+?\.(?:m3u8|mpd|mp4|m4v|webm|mov|mp3|m4a)(?:\?[^\s"'<>`\\(){}|^]*)?(?=$|[^\w/.-])/gi;
      for (const [link] of clean.matchAll(pattern)) {
        if (found >= 10) break;
        found++;
        source(link, { title: pageTitle });
      }
    }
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

/** What a subtitle track is in ('vtt' or 'srt', from its type or address; a WebVTT one when nothing says), or '' for another kind. */
function subtitleFormat(mime, url) {
  const type = text(mime, 60).toLowerCase();
  if (/vtt/.test(type)) return 'vtt';
  if (/subrip|srt/.test(type)) return 'srt';
  let path = '';
  try { path = new URL(url).pathname.toLowerCase(); } catch { return ''; }
  const extension = (/\.([a-z0-9]{2,6})$/.exec(path) || [])[1] || '';
  return extension === 'srt' ? 'srt' : !extension || extension === 'vtt' || extension === 'webvtt' ? 'vtt' : '';
}

const ENTITIES = Object.freeze({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' });
function decodeEntities(value) {
  return String(value).replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1').replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (entity, name) => {
    if (name[0] !== '#') return ENTITIES[name.toLowerCase()] ?? entity;
    const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    try { return String.fromCodePoint(code); } catch { return entity; }
  }).trim();
}

/** An HTML / XML tag's attributes, by lower-cased name. */
function attributesOf(tag) {
  const attributes = {};
  for (const match of String(tag).matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attributes[match[1].toLowerCase()] = decodeEntities(match[2] ?? match[3]);
  return attributes;
}

async function textAt(fetchImplementation, url, headers) {
  try {
    const response = await fetchImplementation(url, headers ? { headers } : {});
    return response.ok ? (await response.text()).slice(0, MANIFEST_TEXT_MAX) : '';
  } catch {
    return '';
  }
}

/** The WebVTT subtitles an HLS master lists (each a playlist of one file, or the file itself). */
async function hlsSubtitles(fetchImplementation, master, masterUrl, headers) {
  const subtitles = [], languages = new Set();
  for (const [line] of master.matchAll(/^#EXT-X-MEDIA:.*TYPE=SUBTITLES.*$/gm)) {
    if (subtitles.length >= HLS_SUBTITLES_MAX) break;
    const field = (name) => (new RegExp(`[:,]${name}="([^"]*)"`).exec(line) || [])[1] || '';
    const language = text(field('LANGUAGE'), 20) || 'und';
    const playlistUrl = absoluteUrl(field('URI'), masterUrl);
    if (!playlistUrl || languages.has(language)) continue;
    let url = /\.vtt(?:[?#]|$)/i.test(playlistUrl) ? playlistUrl : '';
    if (!url) {
      const segments = (await textAt(fetchImplementation, playlistUrl, headers)).split(/\r?\n/).map((entry) => entry.trim()).filter((entry) => entry && !entry.startsWith('#'));
      if (segments.length === 1) url = absoluteUrl(segments[0], playlistUrl);
    }
    const format = url && subtitleFormat('', url);
    if (!format) continue;
    languages.add(language);
    subtitles.push({ url, format, language, label: text(field('NAME'), 60) });
  }
  return subtitles;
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
    const match = /^https?:\/\/(?:content\.jwplatform|cdn\.jwplayer)\.com\/(?:v2\/)?playlists\/([a-zA-Z0-9]{8})(?=[/?#.]|$)/.exec(url.href);
    return match ? { provider: 'jwplayer', id: match[1], playlist: true } : null;
  },
  (url) => {
    const match = /^https?:\/\/(?:stream|player)\.mux\.com\/([a-zA-Z0-9]{20,80})(?:\.m3u8)?(?:[/?#]|$)/.exec(url.href);
    if (!match) return null;
    const token = url.searchParams.get('token') || url.searchParams.get('playback-token') || '';
    const title = text(url.searchParams.get('metadata-video-title') || '');
    return { provider: 'mux', id: match[1], ...(JWT.test(token) ? { token } : {}), ...(title ? { title } : {}) };
  },
  (url) => {
    const host = /^(?:(?:watch|iframe|embed)\.)?(customer-[a-z0-9]+\.)?(cloudflarestream\.com|videodelivery\.net|bytehighway\.net)$/.exec(url.hostname);
    if (!host) return null;
    const value = /^\/embed\/[^/]+\.js$/.test(url.pathname) ? url.searchParams.get('video') || '' : url.pathname.split('/')[1] || '';
    return cloudflareTarget(value, host[1] ? `${host[1]}${host[2]}` : host[2] === 'bytehighway.net' ? 'bytehighway.net' : 'videodelivery.net');
  },
  (url) => {
    const match = /^https?:\/\/(?:(?:iframe|player)\.mediadelivery\.net|video\.bunnycdn\.com)\/(?:embed|play)\/(\d+)\/([\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12})(?:[/?#]|$)/.exec(url.href);
    if (!match) return null;
    const token = url.searchParams.get('token') || '', expires = url.searchParams.get('expires') || '';
    return { provider: 'bunny', library: match[1], id: match[2], ...(/^[\w-]{1,200}$/.test(token) && /^\d{1,12}$/.test(expires) ? { token, expires } : {}) };
  },
  (url) => {
    const match = /^https?:\/\/(?:embed|vod)\.api\.video\/vod\/(vi\w{10,40})(?:\/token\/([\w-]{1,100}))?(?:[/?#]|$)/.exec(url.href);
    if (!match) return null;
    const token = match[2] || url.searchParams.get('token') || '';
    return { provider: 'apivideo', id: match[1], ...(/^[\w-]{1,100}$/.test(token) ? { token } : {}) };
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

/** A Cloudflare Stream video from its id or a signed token (a JWT whose subject is the id), or null. */
function cloudflareTarget(value, host) {
  if (/^[\da-f]{32}$/.test(value)) return { provider: 'cloudflare', id: value, host };
  if (!JWT.test(value) || value.length > 4096) return null;
  try {
    const claims = JSON.parse(atob(value.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return /^[\da-f]{32}$/.test(claims && claims.sub) ? { provider: 'cloudflare', id: claims.sub, token: value, host } : null;
  } catch {
    return null;
  }
}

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
    case 'jwplayer': {
      if (/^[a-zA-Z0-9]{8}$/.test(id)) return { provider: 'jwplayer', id };
      // (a feed of the player's own: a JW Platform one is asked of its API, any other is read as it is)
      const url = webUrl(hint.url);
      return url ? addressTarget(url, referer) || withReferer({ provider: 'jwplayer', id: hashOf(url), feed: url }) : null;
    }
    case 'mux': {
      if (!/^[a-zA-Z0-9]{20,80}$/.test(id)) return null;
      const token = text(hint.token, 4096), thumbnailToken = text(hint.thumbnailToken, 4096), title = text(hint.title);
      return withReferer({
        provider: 'mux', id, ...(JWT.test(token) ? { token } : {}), ...(JWT.test(thumbnailToken) ? { thumbnailToken } : {}), ...(title ? { title } : {}), ...(hint.drm === true ? { drm: true } : {}),
      });
    }
    case 'cloudflare': {
      const target = cloudflareTarget(text(hint.id, 4096), CLOUDFLARE_HOST.test(text(hint.host)) ? text(hint.host) : 'videodelivery.net');
      return target && withReferer({ ...target, ...(text(hint.title) ? { title: text(hint.title) } : {}) });
    }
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

/** A file a page's player plays (or a subtitle track it has), as a target, or null. */
function playerTarget(hint, referer) {
  const url = webUrl(hint.url);
  if (url && hint.kind === 'subtitle') {
    const format = subtitleFormat(hint.mime, url);
    if (!format) return null;
    const title = text(hint.title), language = text(hint.language, 20);
    const label = text(hint.label, 60) || (language ? languageName(language) : '');
    return {
      provider: 'player', id: hashOf(url), url, kind: 'subtitle', format, title: title && label ? `${title} (${label})` : title || label, quality: language,
      ...(referer ? { referer } : {}),
    };
  }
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
      if (target && ['mux', 'cloudflare'].includes(target.provider) && !target.title && text(hint.title)) target.title = text(hint.title);
      if (target) add(target);
      // (the files of a known player's own frame are that player's: asked of its site, not taken one by one)
      else if (hint.provider === 'player' && !addressTarget(webUrl(hint.frameUrl))) players.push(playerTarget(hint, referer));
    } else add(hintTarget(hint, referer));
  }
  for (const player of players.filter((entry) => entry && entry.kind !== 'subtitle')) add(player);
  for (const player of players.filter((entry) => entry && entry.kind === 'subtitle')) add(player);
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
/** One JW Player playlist entry's rows (DRM sources left out): { items, protected? }. */
async function jwplayerRows(entry, { id, base, headers }, fetchImplementation) {
  const listed = Array.isArray(entry.sources) ? entry.sources : entry.file ? [{ file: entry.file, type: entry.type, label: entry.label }] : [];
  const sources = listed.filter((source) => source && typeof source === 'object').map((source) => ({ ...source, file: absoluteUrl(source.file, base) })).filter((source) => source.file);
  const clear = sources.filter((source) => !source.drm);
  if (!clear.length) return sources.length ? { items: [], protected: true } : { items: [] };
  const files = [], audios = [];
  let manifest = null;
  for (const source of clear) {
    const media = mediaOf(source.type, source.file);
    if (!media) continue;
    if (['hls', 'dash'].includes(media.format)) { if (!manifest) manifest = { url: source.file, format: media.format, ...(headers ? { headers } : {}) }; continue; }
    if (media.kind === 'video' && ['mp4', 'webm'].includes(media.format)) {
      files.push({ url: source.file, format: media.format, height: number(source.height) || number((/(\d{3,4})p/.exec(text(source.label)) || [])[1]), width: number(source.width), size: number(source.filesize), bandwidth: number(source.bitrate) });
    } else if (media.kind === 'audio') {
      audios.push({ url: source.file, format: media.format, size: number(source.filesize), bitrate: number(source.bitrate) / 1000 });
    }
  }
  files.sort((first, second) => (first.format === 'mp4' ? 0 : 1) - (second.format === 'mp4' ? 0 : 1) || second.size - first.size);
  const subtitles = (Array.isArray(entry.tracks) ? entry.tracks : [])
    .filter((track) => track && ['captions', 'subtitles'].includes(track.kind || 'captions') && /\.(?:vtt|srt)(?:[?#]|$)/.test(track.file || ''))
    .map((track, index) => {
      const label = text(track.label, 60);
      return { url: absoluteUrl(track.file, base), format: /\.srt(?:[?#]|$)/.test(track.file) ? 'srt' : 'vtt', language: text(track.language, 20) || label || String(index), label };
    });
  const images = (Array.isArray(entry.images) ? entry.images : []).filter((image) => image && webUrl(image.src) && /^image\/(?:jpeg|png)/.test(image.type || 'image/jpeg'));
  const image = absoluteUrl(entry.image, base);
  const picture = (images.sort((first, second) => number(second.width) - number(first.width))[0] || {}).src || image;
  const items = await videoRows({ provider: 'jwplayer', id, title: text(entry.title), thumbnail: image || picture, duration: Math.round(number(entry.duration)), ...(headers ? { headers } : {}) },
    { files, manifest, audios, subtitles, picture }, fetchImplementation);
  return { items };
}

/** A JW Player feed of the page's own (JSON: { playlist } or a list; or RSS / MRSS) as playlist entries. */
async function jwplayerFeed(fetchImplementation, url, headers) {
  const body = (await textAt(fetchImplementation, url, headers)).trim();
  if (/^[[{]/.test(body)) {
    try {
      const feed = JSON.parse(body);
      return (Array.isArray(feed) ? feed : Array.isArray(feed.playlist) ? feed.playlist : [feed]).slice(0, PLAYLIST_MAX);
    } catch {
      return [];
    }
  }
  const entries = [];
  for (const [, item] of body.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)) {
    if (entries.length >= PLAYLIST_MAX) break;
    const valueOf = (name) => decodeEntities((new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`, 'i').exec(item) || [])[1] || '');
    const sources = [], files = new Set();
    for (const [tag] of item.matchAll(/<(?:jwplayer:source|media:content|enclosure)\b[^>]*>/gi)) {
      const attributes = attributesOf(tag);
      const file = attributes.file || attributes.url;
      if (!file || files.has(file)) continue;
      files.add(file);
      sources.push({ file, type: attributes.type, label: attributes.label, height: attributes.height, width: attributes.width, filesize: attributes.filesize || attributes.length, duration: attributes.duration });
    }
    const tracks = [...item.matchAll(/<jwplayer:track\b[^>]*>/gi)].map(([tag]) => attributesOf(tag));
    const mediaId = [valueOf('jwplayer:mediaid'), valueOf('guid')].find((value) => /^[a-zA-Z0-9]{8}$/.test(value)) || '';
    entries.push({
      title: valueOf('title'), mediaid: mediaId, image: attributesOf((/<media:thumbnail\b[^>]*>/i.exec(item) || [''])[0]).url || valueOf('jwplayer:image'), sources, tracks,
      duration: number((sources.find((source) => number(source.duration)) || {}).duration),
    });
  }
  return entries;
}

async function jwplayer(target, { fetch: fetchImplementation, pageUrl }) {
  let entries = [], base = 'https://cdn.jwplayer.com/', headers = null;
  if (target.feed) {
    const referer = webUrl(target.referer) || webUrl(pageUrl);
    headers = referer ? { Referer: referer } : null;
    base = webUrl(target.feed);
    entries = base ? await jwplayerFeed(fetchImplementation, base, headers) : [];
  } else {
    if (!target.playlist) {
      const { body } = await answerOf(fetchImplementation, `https://cdn.jwplayer.com/v2/media/${target.id}`);
      entries = body && Array.isArray(body.playlist) ? body.playlist.slice(0, 1) : [];
    }
    // (a feed address names a media or a playlist alike)
    if (!entries.length) {
      const { body } = await answerOf(fetchImplementation, `https://cdn.jwplayer.com/v2/playlists/${target.id}?page_limit=${PLAYLIST_MAX}`);
      entries = body && Array.isArray(body.playlist) ? body.playlist.slice(0, PLAYLIST_MAX) : [];
    }
  }
  const single = !target.feed && !target.playlist && entries.length === 1;
  const items = [];
  let locked = false;
  for (const [index, entry] of entries.entries()) {
    if (!entry || typeof entry !== 'object') continue;
    const mediaId = /^[a-zA-Z0-9]{8}$/.test(entry.mediaid || '') ? entry.mediaid : '';
    const result = await jwplayerRows(entry, { id: single ? target.id : mediaId || `${target.id}-${index}`, base, headers }, fetchImplementation);
    locked ||= !!result.protected;
    items.push(...result.items);
  }
  return items.length || !locked ? { items } : { items: [], protected: true };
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

// ---------------------------------------------------------------------------------------------------------- Mux
async function mux(target, { fetch: fetchImplementation, pageUrl }) {
  if (target.drm) return { items: [], protected: true };
  const referer = webUrl(target.referer) || webUrl(pageUrl);
  const headers = referer ? { Referer: referer } : null;
  const url = `https://stream.mux.com/${target.id}.m3u8${target.token ? `?token=${encodeURIComponent(target.token)}` : ''}`;
  const master = await textAt(fetchImplementation, url, headers);
  if (!master.startsWith('#EXTM3U')) return { items: [] };
  if (HLS_DRM.test(master)) return { items: [], protected: true };
  // (a signed video's picture needs a token of its own)
  const picture = target.token && !target.thumbnailToken ? '' : `https://image.mux.com/${target.id}/thumbnail.jpg${target.thumbnailToken ? `?token=${encodeURIComponent(target.thumbnailToken)}` : ''}`;
  const items = await videoRows({ provider: 'mux', id: target.id, title: text(target.title), thumbnail: picture, ...(headers ? { headers } : {}) },
    { manifest: { url, format: 'hls', ...(headers ? { headers } : {}) }, subtitles: await hlsSubtitles(fetchImplementation, master, url, headers), picture }, fetchImplementation);
  return { items };
}

// ---------------------------------------------------------------------------------------------------------- Cloudflare Stream
async function cloudflare(target, { fetch: fetchImplementation, pageUrl }) {
  const host = CLOUDFLARE_HOST.test(target.host || '') ? target.host : 'videodelivery.net';
  const base = `https://${host}/${target.token || target.id}/`;
  const referer = webUrl(target.referer) || webUrl(pageUrl);
  const headers = referer ? { Referer: referer } : null;
  const url = `${base}manifest/video.m3u8`;
  const master = await textAt(fetchImplementation, url, headers);
  if (!master.startsWith('#EXTM3U')) return { items: [] };
  if (HLS_DRM.test(master)) return { items: [], protected: true };
  const picture = `${base}thumbnails/thumbnail.jpg`;
  const items = await videoRows({ provider: 'cloudflare', id: target.id, title: text(target.title), thumbnail: picture, ...(headers ? { headers } : {}) },
    { manifest: { url, format: 'hls', ...(headers ? { headers } : {}) }, subtitles: await hlsSubtitles(fetchImplementation, master, url, headers), picture }, fetchImplementation);
  const index = items.findIndex((item) => item.format === 'hls');
  if (index >= 0) items.splice(index + 1, 0, { ...items[index], key: `cloudflare:${target.id}:dash`, url: `${base}manifest/video.mpd`, format: 'dash' });
  return { items };
}

// ---------------------------------------------------------------------------------------------------------- Bunny Stream
async function bunny(target, { fetch: fetchImplementation, pageUrl }) {
  const query = target.token && target.expires ? `?token=${encodeURIComponent(target.token)}&expires=${encodeURIComponent(target.expires)}` : '';
  const embedUrl = `https://iframe.mediadelivery.net/embed/${target.library}/${target.id}${query}`;
  // (the embed page answers only a page it may be shown on; its files only the embed page itself)
  const page = await textAt(fetchImplementation, embedUrl, { Referer: webUrl(target.referer) || webUrl(pageUrl) || 'https://iframe.mediadelivery.net/' });
  if (!page) return { items: [] };
  if (/\bisEntDrm\s*=\s*true\b/.test(page)) return { items: [], protected: true };
  const headers = { Referer: embedUrl };
  const metas = {};
  for (const [tag] of page.matchAll(/<meta\b[^>]*>/gi)) {
    const attributes = attributesOf(tag);
    const name = attributes.property || attributes.name;
    if (name && !(name in metas)) metas[name] = attributes.content || '';
  }
  const files = [], subtitles = [];
  let manifest = null;
  const addFile = (url) => {
    const media = url && mediaOf('', url);
    if (media && media.format === 'mp4' && !files.some((file) => file.url === url)) files.push({ url, format: 'mp4', height: number((/play_(\d+)p/.exec(url) || [])[1]) });
  };
  for (const [tag] of page.matchAll(/<source\b[^>]*>/gi)) {
    const attributes = attributesOf(tag);
    const url = absoluteUrl(attributes.src, embedUrl);
    const media = url && mediaOf(attributes.type, url);
    if (media && ['hls', 'dash'].includes(media.format)) { if (!manifest) manifest = { url, format: media.format, headers }; } else addFile(url);
  }
  addFile(absoluteUrl(metas['og:video:url'] || metas['og:video'], embedUrl));
  const original = webUrl((/(?:var|const|let)\s+originalUrl\s*=\s*["']([^"']+)["']/.exec(page) || [])[1]);
  if (original) {
    try {
      const response = await fetchImplementation(original, { method: 'HEAD', headers });
      if (response.ok) files.unshift({ url: original, format: 'mp4', height: 0, size: number(response.headers && response.headers.get && response.headers.get('content-length')) });
    } catch {}
  }
  for (const [tag] of page.matchAll(/<track\b[^>]*>/gi)) {
    const attributes = attributesOf(tag);
    const url = absoluteUrl(attributes.src, embedUrl), format = url && subtitleFormat('', url);
    if (format && ['captions', 'subtitles'].includes(attributes.kind || 'subtitles')) subtitles.push({ url, format, language: text(attributes.srclang, 20) || 'und', label: text(attributes.label, 60) });
  }
  const video = attributesOf((/<video\b[^>]*>/i.exec(page) || [''])[0]);
  let configured = null;
  try { configured = JSON.parse(video['data-plyr-config'] || 'null'); } catch {}
  const picture = absoluteUrl(video['data-poster'] || metas['og:image'], embedUrl);
  const items = await videoRows({
    provider: 'bunny', id: target.id, title: text(configured && configured.title) || text(metas['og:title']), thumbnail: picture, duration: Math.round(number(metas['video:duration'])), headers,
  }, { files, manifest, subtitles, picture }, fetchImplementation);
  return { items };
}

// ---------------------------------------------------------------------------------------------------------- api.video
async function apivideo(target, { fetch: fetchImplementation }) {
  const base = `https://vod.api.video/vod/${target.id}${target.token ? `/token/${target.token}` : ''}/`;
  const { body } = await answerOf(fetchImplementation, `${base}player.json`);
  if (!body || !body.video || typeof body.video !== 'object') return { items: [] };
  const url = `${base}hls/manifest.m3u8`;
  const master = await textAt(fetchImplementation, url);
  const files = body.video.mp4 ? [{ url: `${base}mp4/source.mp4`, format: 'mp4' }] : [];
  const picture = `${base}thumbnail.jpg`;
  const items = await videoRows({ provider: 'apivideo', id: target.id, title: text(body.title), thumbnail: picture },
    { files, manifest: { url, format: 'hls' }, subtitles: master ? await hlsSubtitles(fetchImplementation, master, url) : [], picture }, fetchImplementation);
  return { items };
}

// ---------------------------------------------------------------------------------------------------------- other players
function player(target) {
  const url = webUrl(target.url);
  const media = url && mediaOf('', url);
  const format = target.format || (media && media.format);
  if (!url || !format) return { items: [] };
  const referer = webUrl(target.referer);
  const kind = ['audio', 'subtitle'].includes(target.kind) ? target.kind : 'video';
  const height = number(target.height);
  return {
    items: [{
      key: `player:${target.id || hashOf(url)}`, provider: 'player', kind, url, format, ...(text(target.title) ? { title: text(target.title) } : {}),
      ...(webUrl(target.thumbnail) ? { thumbnail: target.thumbnail } : {}), duration: number(target.duration), height, width: number(target.width),
      ...(text(target.quality, 30) || height ? { quality: text(target.quality, 30) || `${height}p` } : {}), ...(referer ? { headers: { Referer: referer } } : {}), sources: ['site'],
    }],
  };
}

const RESOLVERS = Object.freeze({ vimeo, dailymotion, wistia, brightcove, jwplayer, kaltura, vidyard, streamable, loom, twitch, rutube, mux, cloudflare, bunny, apivideo });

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
