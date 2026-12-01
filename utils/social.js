// Social and video sites for the media downloader (utils/media-sites.js), read the way yt-dlp's extractors read them:
// VK Video, OK.ru, Dzen, Yandex Video, Yandex Disk, Facebook, Instagram, X / Twitter, TikTok, Reddit and Bilibili.
//   - one row per quality (other files of that quality are its variants); a separate sound track goes with each picture-only
//     file (`audio`) and is a row of its own; the HLS / DASH master is a row only when there is no file;
//   - subtitles, a post's pictures and a TikTok's sound are rows too;
//   - DRM sources are left out: a video that has only those is { items: [], protected: true }.
// `fetch` and `pageFetch` are passed in (the background's own; the tests give fake ones). No chrome.*.

const TARGETS_MAX = 20;
const TEXT_MAX = 8 * 1024 * 1024;
const FORM = 'application/x-www-form-urlencoded';
const VK_HEIGHTS = Object.freeze([144, 240, 360, 480, 720, 1080, 1440, 2160]);
const OK_HEIGHTS = Object.freeze({ mobile: 144, lowest: 240, low: 360, sd: 480, hd: 720, full: 1080, quad: 1440, ultra: 2160 });
const OKCDN_HEIGHTS = Object.freeze({ 4: 144, 0: 240, 1: 360, 2: 480, 3: 720, 5: 1080, 6: 1440, 7: 2160 });
const INSTAGRAM_HEADERS = Object.freeze({ 'X-IG-App-ID': '936619743392459', 'X-ASBD-ID': '359341', 'X-IG-WWW-Claim': '0' });
const INSTAGRAM_QUERY = 'PolarisLoggedOutDesktopWWWPostRootContentQuery';
const INSTAGRAM_DOCUMENT = '27130156389949648';
const SHORTCODE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const TIKTOK_HEADERS = Object.freeze({ Referer: 'https://www.tiktok.com/' });
const BILIBILI_HEADERS = Object.freeze({ Referer: 'https://www.bilibili.com/' });
const CODEC_RANKS = Object.freeze({ h264: 0, h265: 1, vp9: 2, av1: 3 });
const IMAGE_FORMATS = Object.freeze({ jpg: 'jpg', jpeg: 'jpg', png: 'png', webp: 'webp', gif: 'gif', avif: 'avif', heic: 'heic' });
const MEDIA_TYPES = Object.freeze({ video: 'video', audio: 'audio', image: 'image' });
const SITES = Object.freeze({
  vk: /(?:^|\.)(?:vk\.com|vk\.ru|vkvideo\.ru)$/,
  ok: /(?:^|\.)(?:ok\.ru|odnoklassniki\.ru)$/,
  dzen: /(?:^|\.)dzen\.ru$|^zen\.yandex\.(?:ru|com)$/,
  yandexdisk: /^(?:disk\.yandex\.[a-z.]{2,6}|disk\.360\.yandex\.ru|yadi\.sk)$/,
  facebook: /(?:^|\.)facebook\.com$/,
  instagram: /(?:^|\.)instagram\.com$/,
  twitter: /^(?:(?:www|mobile)\.)?(?:twitter|x)\.com$/,
  tiktok: /(?:^|\.)tiktok\.com$/,
  reddit: /(?:^|\.)reddit\.com$/,
  bilibili: /(?:^|\.)bilibili\.com$/,
});

// ------------------------------------------------------------------------------------------------------- in the page
/** Runs in the web page (every frame, world MAIN): what only the page knows (its players' data, the videos in a feed). Never throws. */
export function pageHints() {
  const hints = [];
  let total = 0;
  const attempt = (work) => { try { work(); } catch {} };
  const add = (hint) => {
    const size = JSON.stringify(hint).length;
    if (hints.length >= 50 || total + size > 100000) return false;
    total += size;
    hints.push(hint);
    return true;
  };
  const string = (value, max = 300) => (typeof value === 'string' ? value.slice(0, max) : typeof value === 'number' ? String(value) : '');
  const address = (value) => (typeof value === 'string' && /^https?:\/\//.test(value) && value.length <= 4000 ? value : '');
  const meta = (name) => {
    const element = document.querySelector(`meta[property="${name}"], meta[name="${name}"]`);
    return element ? string(element.getAttribute('content')) : '';
  };
  const objectAt = (text, start) => {
    const pattern = /[[{]/g;
    pattern.lastIndex = start;
    const found = pattern.exec(text);
    if (!found) return null;
    let depth = 0, quoted = false, escaped = false;
    for (let i = found.index; i < text.length; i++) {
      const character = text[i];
      if (quoted) {
        if (escaped) escaped = false;
        else if (character === '\\') escaped = true;
        else if (character === '"') quoted = false;
      } else if (character === '"') quoted = true;
      else if (character === '{' || character === '[') depth++;
      else if ((character === '}' || character === ']') && --depth === 0) return JSON.parse(text.slice(found.index, i + 1));
    }
    return null;
  };
  const host = location.hostname;
  const path = location.pathname;

  if (/(?:^|\.)(?:vk\.com|vk\.ru|vkvideo\.ru)$/.test(host)) attempt(() => {
    const known = new Set();
    const current = /(?:^|[/?=])(?:video|clip)(-?\d+_\d+)/.exec(`${path}?${new URLSearchParams(location.search).get('z') || ''}`);
    if (current) {
      known.add(current[1]);
      add({ provider: 'vk', id: current[1], title: meta('og:title') || string(document.title) });
    }
    for (const element of document.querySelectorAll('[data-video]')) {
      const id = string(element.getAttribute('data-video'), 40);
      if (known.size >= 10) break;
      if (!/^-?\d+_\d+$/.test(id) || known.has(id)) continue;
      known.add(id);
      add({ provider: 'vk', id });
    }
  });

  if (/(?:^|\.)(?:ok\.ru|odnoklassniki\.ru)$/.test(host)) attempt(() => {
    const known = new Set();
    for (const element of document.querySelectorAll('[data-options]')) {
      if (known.size >= 10) break;
      attempt(() => {
        const options = JSON.parse(element.getAttribute('data-options'));
        let metadata = options && options.flashvars && options.flashvars.metadata;
        if (typeof metadata === 'string') metadata = JSON.parse(metadata);
        const id = string(metadata && metadata.movie && metadata.movie.id, 40);
        if (/^\d+$/.test(id) && !known.has(id)) {
          known.add(id);
          add({ provider: 'ok', id });
        }
      });
    }
  });

  if (/(?:^|\.)dzen\.ru$|^zen\.yandex\.(?:ru|com)$/.test(host)) attempt(() => {
    const response = window._params && window._params.ssrData && window._params.ssrData.videoMetaResponse;
    const video = response && response.video;
    const id = (/^\/(?:video\/watch|shorts)\/([\da-f]{24})/.exec(path) || [])[1];
    if (!video || !id || !string(response.link, 2000).includes(id) || !Array.isArray(video.streams)) return;
    add({
      provider: 'dzen', id, title: string(response.title), thumbnail: address(response.image), duration: Number(video.duration) || 0,
      streams: video.streams.map(address).filter(Boolean).slice(0, 20),
      resolutions: (Array.isArray(video.resolutions) ? video.resolutions : []).slice(0, 12).map((entry) => ({ width: Number(entry.width) || 0, height: Number(entry.height) || 0, size: Number(entry.sizeInBytes) || 0 })),
    });
  });

  if (/(?:^|\.)facebook\.com$/.test(host)) attempt(() => {
    const videos = new Map();
    const visit = (value, depth) => {
      if (!value || typeof value !== 'object' || depth > 80) return;
      if (Array.isArray(value)) {
        for (const entry of value) visit(entry, depth + 1);
        return;
      }
      const delivery = value.videoDeliveryLegacyFields && typeof value.videoDeliveryLegacyFields === 'object' ? value.videoDeliveryLegacyFields : value;
      const pick = (...names) => {
        for (const name of names) {
          const found = address(delivery[name]) || address(value[name]);
          if (found) return found;
        }
        return '';
      };
      const id = string(value.video_id || value.id, 40);
      const sd = pick('browser_native_sd_url', 'playable_url', 'sd_src_no_ratelimit', 'sd_src');
      const hd = pick('browser_native_hd_url', 'playable_url_quality_hd', 'hd_src_no_ratelimit', 'hd_src');
      const manifest = pick('dash_manifest_url');
      const xml = [delivery.dash_manifest_xml_string, value.dash_manifest_xml_string, value.dash_manifest].find((entry) => typeof entry === 'string' && entry.includes('<MPD')) || '';
      if (/^\d+$/.test(id) && (sd || hd || manifest || xml)) {
        const thumbnail = (value.thumbnailImage && value.thumbnailImage.uri) || (value.preferred_thumbnail && value.preferred_thumbnail.image && value.preferred_thumbnail.image.uri);
        const locales = Array.isArray(value.video_available_captions_locales) ? value.video_available_captions_locales : [];
        const captions = locales.map((entry) => ({ url: address(entry && entry.captions_url), language: string(entry && entry.locale, 20) })).filter((entry) => entry.url);
        const single = address(value.captions_url) || address(value.subtitles_src);
        if (!captions.length && single) captions.push({ url: single, language: '' });
        const found = {
          provider: 'facebook', id, sd, hd, manifest, xml, title: string(value.title && value.title.text), thumbnail: address(thumbnail),
          width: Number(value.width || value.original_width) || 0, height: Number(value.height || value.original_height) || 0,
          duration: Number(value.length_in_second) || Number(value.playable_duration_in_ms) / 1000 || 0, captions: captions.slice(0, 20),
        };
        const kept = videos.get(id) || {};
        for (const [name, entry] of Object.entries(found)) if (!kept[name] || (Array.isArray(kept[name]) && !kept[name].length)) kept[name] = entry;
        videos.set(id, kept);
      }
      for (const name in value) visit(value[name], depth + 1);
    };
    for (const script of document.querySelectorAll('script[type="application/json"]')) {
      const text = script.textContent || '';
      if (/browser_native|playable_url|dash_manifest|hd_src|sd_src/.test(text)) attempt(() => visit(JSON.parse(text), 0));
    }
    for (const script of document.scripts) {
      const text = script.textContent || '';
      for (let index = text.indexOf('"videoData":['); index >= 0; index = text.indexOf('"videoData":[', index + 13)) attempt(() => visit(objectAt(text, index + 12), 0));
    }
    for (const video of videos.values()) if (!add(video) && video.xml) add({ ...video, xml: '' });
  });

  if (/(?:^|\.)instagram\.com$/.test(host)) attempt(() => {
    const code = (/^\/(?:[\w.]+\/)?(?:p|reels?|tv)\/([\w-]{5,})/.exec(path) || [])[1];
    if (!code) return;
    let lsd = '';
    for (const script of document.scripts) {
      const found = /"LSD",\[\],\{"token":"([\w-]+)"/.exec(script.textContent || '');
      if (found) { lsd = found[1]; break; }
    }
    add({ provider: 'instagram', id: code, ...(lsd ? { lsd } : {}) });
  });

  attempt(() => {
    const known = new Set();
    const links = [...document.querySelectorAll('blockquote.twitter-tweet a[href], blockquote.twitter-video a[href]')];
    if (/^(?:(?:www|mobile)\.)?(?:twitter|x)\.com$/.test(host)) {
      for (const article of document.querySelectorAll('article')) {
        if (!article.querySelector('[data-testid="videoPlayer"], [data-testid="tweetPhoto"]')) continue;
        const time = article.querySelector('a[href*="/status/"] time');
        if (time) links.push(time.closest('a'));
      }
    }
    for (const link of links) {
      const id = (/\/status(?:es)?\/(\d+)/.exec(link.getAttribute('href') || '') || [])[1];
      if (!id || known.has(id) || known.size >= 10) continue;
      known.add(id);
      add({ provider: 'twitter', id });
    }
  });

  attempt(() => {
    for (const element of document.querySelectorAll('blockquote.tiktok-embed[data-video-id]')) {
      const id = string(element.getAttribute('data-video-id'), 30);
      if (/^\d+$/.test(id)) add({ provider: 'tiktok', id });
    }
  });
  if (/(?:^|\.)tiktok\.com$/.test(host)) attempt(() => {
    const script = document.getElementById('__UNIVERSAL_DATA_FOR_REHYDRATION__');
    const detail = script && JSON.parse(script.textContent).__DEFAULT_SCOPE__['webapp.video-detail'];
    const item = detail && detail.statusCode === 0 && detail.itemInfo && detail.itemInfo.itemStruct;
    if (!item || !/^\d+$/.test(String(item.id)) || !path.includes(String(item.id))) return;
    const keep = new Set([
      'id', 'desc', 'author', 'uniqueId', 'video', 'width', 'height', 'duration', 'cover', 'originCover', 'playAddr', 'bitrateInfo', 'CodecType',
      'Bitrate', 'PlayAddr', 'DataSize', 'Width', 'Height', 'UrlList', 'subtitleInfos', 'Url', 'LanguageCodeName', 'Format', 'music', 'title',
      'authorName', 'playUrl', 'imagePost', 'images', 'imageURL', 'urlList', 'imageWidth', 'imageHeight',
    ]);
    add({ provider: 'tiktok', id: String(item.id), item: JSON.parse(JSON.stringify(item, function (key, value) { return key === '' || Array.isArray(this) || keep.has(key) ? value : undefined; })) });
  });

  if (/(?:^|\.)reddit\.com$/.test(host)) attempt(() => {
    for (const player of document.querySelectorAll('shreddit-player, shreddit-player-2')) {
      attempt(() => {
        const id = (/^t3_([a-z0-9]+)$/.exec(player.getAttribute('post-id') || '') || [])[1];
        if (!id) return;
        let packaged = null;
        attempt(() => { packaged = JSON.parse(player.getAttribute('packaged-media-json')).playbackMp4s; });
        const files = packaged && Array.isArray(packaged.permutations) ? packaged.permutations : [];
        add({
          provider: 'reddit', id, title: string(player.getAttribute('post-title')), src: address(player.getAttribute('src')), thumbnail: address(player.getAttribute('poster')),
          captions: address(player.getAttribute('caption-url')), duration: Number(packaged && packaged.duration) || 0,
          files: files.slice(0, 10).map(({ source = {} }) => ({ url: address(source.url), width: Number(source.dimensions && source.dimensions.width) || 0, height: Number(source.dimensions && source.dimensions.height) || 0, bandwidth: Number(source.bitrateBps) || 0 })).filter((file) => file.url),
        });
      });
    }
  });

  if (/(?:^|\.)bilibili\.com$/.test(host)) attempt(() => {
    const play = window.__playinfo__ && window.__playinfo__.data;
    const data = window.__INITIAL_STATE__ && window.__INITIAL_STATE__.videoData;
    const dash = play && play.dash;
    if (!dash || !data || !Array.isArray(dash.video) || !path.includes(data.bvid)) return;
    const page = Number(new URLSearchParams(location.search).get('p')) || 1;
    const part = Array.isArray(data.pages) ? data.pages[page - 1] : null;
    const cid = String((part && part.cid) || data.cid);
    const stream = (entry) => ({ url: address(entry.baseUrl || entry.base_url), bandwidth: Number(entry.bandwidth) || 0, codecs: string(entry.codecs, 40), width: Number(entry.width) || 0, height: Number(entry.height) || 0 });
    if (!dash.video.some((entry) => String(entry.baseUrl || entry.base_url).includes(cid))) return;
    add({
      provider: 'bilibili', id: data.bvid, page, title: string(data.title) + (part && data.pages.length > 1 && part.part ? ` - ${string(part.part)}` : ''),
      thumbnail: address(String(data.pic || '').replace(/^http:/, 'https:')), duration: Number(dash.duration) || 0,
      video: dash.video.slice(0, 20).map(stream), audio: (Array.isArray(dash.audio) ? dash.audio : []).slice(0, 10).map(stream),
    });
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
const hostOf = (url) => { try { return new URL(url).hostname; } catch { return ''; } };
const pathOf = (url) => { try { return new URL(url).pathname; } catch { return ''; } };
const jsonOf = (value) => { try { return JSON.parse(value); } catch { return null; } };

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

/** The JSON object or array starting at the first { or [ from `start` (balanced, strings skipped), or null. */
function jsonAt(value, start = 0) {
  if (typeof value !== 'string' || start < 0) return null;
  const pattern = /[[{]/g;
  pattern.lastIndex = start;
  const found = pattern.exec(value);
  if (!found) return null;
  let depth = 0, quoted = false, escaped = false;
  for (let i = found.index; i < value.length; i++) {
    const character = value[i];
    if (quoted) {
      if (escaped) escaped = false;
      else if (character === '\\') escaped = true;
      else if (character === '"') quoted = false;
    } else if (character === '"') quoted = true;
    else if (character === '{' || character === '[') depth++;
    else if ((character === '}' || character === ']') && --depth === 0) return jsonOf(value.slice(found.index, i + 1));
  }
  return null;
}
const jsonAfter = (value, marker) => {
  const index = typeof value === 'string' ? value.indexOf(marker) : -1;
  return index < 0 ? null : jsonAt(value, index + marker.length);
};

function canonical(url) {
  const address = new URL(url);
  address.hash = '';
  return address.href;
}

/** Each site's addresses (its pages, its players' frames): a target, or null. */
const ADDRESSES = [
  (url) => {
    if (!SITES.vk.test(url.hostname)) return null;
    if (url.pathname === '/video_ext.php') {
      const owner = url.searchParams.get('oid') || '', video = url.searchParams.get('id') || '', hash = url.searchParams.get('hash') || '';
      return /^-?\d+$/.test(owner) && /^\d+$/.test(video) ? { provider: 'vk', id: `${owner}_${video}`, ...(/^[\da-f]{1,40}$/.test(hash) ? { hash } : {}) } : null;
    }
    const match = /(?:^|[/?])(?:video|clip)(-?\d+_\d+)/.exec(`${url.pathname}?${url.searchParams.get('z') || ''}`);
    const list = url.searchParams.get('list') || '';
    return match ? { provider: 'vk', id: match[1], ...(/^[\w-]{1,100}$/.test(list) ? { list } : {}) } : null;
  },
  (url) => {
    const match = SITES.ok.test(url.hostname) && /^\/(?:video|videoembed|live)\/(\d+)/.exec(url.pathname);
    return match ? { provider: 'ok', id: match[1] } : null;
  },
  (url) => {
    const match = SITES.dzen.test(url.hostname) && /^\/(?:video\/watch|shorts)\/([\da-f]{24})/.exec(url.pathname);
    return match ? { provider: 'dzen', id: match[1], url: `${url.origin}${match[0]}` } : null;
  },
  (url) => {
    const match = (url.hostname === 'frontend.vh.yandex.ru' && /^\/player\/([\da-f]{32}|[\w-]{12})(?:[/?#.]|$)/.exec(url.pathname))
      || (/^(?:www\.)?yandex\.ru$/.test(url.hostname) && /^\/(?:portal\/(?:video|efir)|efir)?\/?$/.test(url.pathname) && /^([\da-f]{32}|[\w-]{12})$/.exec(url.searchParams.get('stream_id') || ''));
    return match ? { provider: 'yandexvideo', id: match[1] } : null;
  },
  (url) => {
    const match = SITES.yandexdisk.test(url.hostname) && /^\/([di])\/([\w-]{6,})(\/.*)?$/.exec(url.pathname);
    if (!match) return null;
    let path = '';
    try { path = decodeURIComponent((match[3] || '').replace(/\/$/, '')); } catch {}
    return { provider: 'yandexdisk', id: match[2], url: `${url.origin}/${match[1]}/${match[2]}`, ...(path ? { path } : {}) };
  },
  (url) => {
    if (url.hostname === 'fb.watch') {
      const code = (/^\/([\w-]{5,})\/?$/.exec(url.pathname) || [])[1];
      return code ? { provider: 'facebook', id: code, url: canonical(url) } : null;
    }
    if (!SITES.facebook.test(url.hostname)) return null;
    if (url.pathname === '/plugins/video.php') {
      const inner = addressTarget(url.searchParams.get('href') || '');
      return inner && inner.provider === 'facebook' ? { ...inner, url: url.href } : null;
    }
    const match = /^\/(?:[^/]+\/videos\/(?:[^/]+\/)?|reel\/)(\d+)/.exec(url.pathname) || /^\/share\/[vr]\/([\w-]+)/.exec(url.pathname)
      || (/^\/(?:watch(?:\/live)?\/?|video\.php)$/.test(url.pathname) && /^(\d+)$/.exec(url.searchParams.get('v') || ''));
    return match ? { provider: 'facebook', id: match[1], url: canonical(url) } : null;
  },
  (url) => {
    const match = SITES.instagram.test(url.hostname) && /^\/(?:[\w.]+\/)?(?:p|reels?|tv)\/([\w-]{5,})/.exec(url.pathname);
    return match ? { provider: 'instagram', id: match[1] } : null;
  },
  (url) => {
    const match = (SITES.twitter.test(url.hostname) && /^\/(?:[\w]{1,30}|i(?:\/web)?)\/status(?:es)?\/(\d+)/.exec(url.pathname))
      || (url.hostname === 'platform.twitter.com' && /^\/embed\/Tweet\.html$/.test(url.pathname) && /^(\d+)$/.exec(url.searchParams.get('id') || ''));
    return match ? { provider: 'twitter', id: match[1] } : null;
  },
  (url) => {
    if (!SITES.tiktok.test(url.hostname)) return null;
    const match = /^\/@([\w.-]+)\/(?:video|photo)\/(\d+)/.exec(url.pathname);
    if (match) return { provider: 'tiktok', id: match[2], user: match[1] };
    const embed = /^\/(?:embed(?:\/v2)?|player\/v1|v)\/(\d+)/.exec(url.pathname);
    return embed ? { provider: 'tiktok', id: embed[1] } : null;
  },
  (url) => {
    if (url.hostname === 'v.redd.it') {
      const video = (/^\/([a-z0-9]{5,})/.exec(url.pathname) || [])[1];
      return video ? { provider: 'reddit', id: video, video } : null;
    }
    const match = (SITES.reddit.test(url.hostname) && /^\/(?:r\/[\w-]+\/)?(?:comments|gallery)\/([a-z0-9]+)/.exec(url.pathname))
      || (/^(?:www\.)?redd\.it$/.test(url.hostname) && /^\/([a-z0-9]+)\/?$/.exec(url.pathname));
    return match ? { provider: 'reddit', id: match[1] } : null;
  },
  (url) => {
    if (!SITES.bilibili.test(url.hostname)) return null;
    const embed = url.hostname === 'player.bilibili.com';
    const id = embed ? (url.searchParams.get('bvid') || (url.searchParams.get('aid') ? `av${url.searchParams.get('aid')}` : '')) : (/^\/video\/((?:BV|bv)[\da-zA-Z]{10}|av\d+)/.exec(url.pathname) || [])[1];
    if (!/^(?:BV[\da-zA-Z]{10}|av\d+)$/i.test(id || '')) return null;
    const page = Number(url.searchParams.get('p')) || 1;
    return { provider: 'bilibili', id: page > 1 ? `${id}_p${page}` : id, video: id, ...(page > 1 ? { page } : {}) };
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
  const { provider } = hint;
  const data = { ...hint };
  delete data.provider;
  delete data.frameUrl;
  delete data.id;
  switch (provider) {
    case 'vk': return /^-?\d+_\d+$/.test(id) ? { provider, id, ...(text(hint.title) ? { title: text(hint.title) } : {}) } : null;
    case 'ok': case 'twitter': return /^\d+$/.test(id) ? { provider, id } : null;
    case 'instagram': return /^[\w-]{5,}$/.test(id) ? { provider, id, ...(/^[\w-]{1,100}$/.test(hint.lsd || '') ? { lsd: hint.lsd } : {}) } : null;
    case 'dzen': return /^[\da-f]{24}$/.test(id) && Array.isArray(hint.streams) ? { provider, id, hint: data } : null;
    case 'facebook': return /^\d+$/.test(id) ? { provider, id, hint: data } : null;
    case 'tiktok': return /^\d+$/.test(id) ? { provider, id, ...(hint.item && typeof hint.item === 'object' ? { hint: data } : {}) } : null;
    case 'reddit': return /^[a-z0-9]+$/.test(id) ? { provider, id, hint: data } : null;
    case 'bilibili': {
      const page = number(hint.page) || 1;
      return /^BV[\da-zA-Z]{10}$/.test(id) && Array.isArray(hint.video) ? { provider, id: page > 1 ? `${id}_p${page}` : id, video: id, ...(page > 1 ? { page } : {}), hint: data } : null;
    }
    default: return null;
  }
}

/** What there is to ask about on this page: the page itself, its frames (embeds), what its frames' pageHints() found. */
export function targetsOf({ pageUrl, frameUrls = [], hints = [] } = {}) {
  const targets = [];
  const known = new Map();
  const add = (target, frameUrl) => {
    if (!target) return;
    const name = `${target.provider}:${target.id}`;
    const kept = known.get(name);
    if (kept) {
      for (const field of ['hint', 'title', 'lsd']) if (target[field] && !kept[field]) kept[field] = target[field];
      return;
    }
    if (targets.length >= TARGETS_MAX) return;
    const entry = { ...target, ...(webUrl(frameUrl) ? { frameUrl } : {}) };
    known.set(name, entry);
    targets.push(entry);
  };
  const page = webUrl(pageUrl);
  if (page) add(addressTarget(page), page);
  for (const frameUrl of Array.isArray(frameUrls) ? frameUrls : []) if (webUrl(frameUrl)) add(addressTarget(frameUrl), frameUrl);
  for (const hint of Array.isArray(hints) ? hints : []) if (hint && typeof hint === 'object') add(hintTarget(hint), webUrl(hint.frameUrl) || page);
  return targets;
}

// ------------------------------------------------------------------------------------------------------- asking
/** A response's text in its own character set (VK answers in windows-1251); a pageFetch() answer already is text. */
async function textOf(response) {
  if (typeof response.text !== 'function') return typeof response.text === 'string' ? response.text : '';
  const type = (response.headers && typeof response.headers.get === 'function' && response.headers.get('content-type')) || '';
  const charset = (/charset=["']?([\w-]+)/i.exec(type) || [])[1] || 'utf-8';
  let decoder = null;
  try { decoder = new TextDecoder(charset); } catch {}
  if (!decoder || decoder.encoding === 'utf-8' || typeof response.arrayBuffer !== 'function') return response.text();
  return decoder.decode(await response.arrayBuffer());
}

/** A request's answer, however it was made: { ok, status, text }; never throws. */
async function answerOf(send, url, init = {}) {
  try {
    const response = await send(url, init);
    if (!response) return { ok: false, status: 0, text: '' };
    return { ok: !!response.ok, status: Number(response.status) || 0, text: (await textOf(response)).slice(0, TEXT_MAX) };
  } catch {
    return { ok: false, status: 0, text: '' };
  }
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

function codecName(codecs) {
  const value = String(codecs || '').toLowerCase();
  if (/^(?:avc|h264)/.test(value)) return 'h264';
  if (/^(?:hev|hvc|h265|bytevc1)/.test(value)) return 'h265';
  if (/^vp0?9/.test(value)) return 'vp9';
  if (/^av0?1/.test(value)) return 'av1';
  if (/^(?:mp3|mp4a\.(?:6b|40\.34))/.test(value)) return 'mp3';
  if (/^(?:mp4a|aac)/.test(value)) return 'aac';
  if (/^opus/.test(value)) return 'opus';
  if (/^(?:flac|fla)/.test(value)) return 'flac';
  return '';
}

function imageFormat(url) {
  const extension = (/\.([a-z]{3,4})$/i.exec(pathOf(url)) || [])[1] || '';
  return IMAGE_FORMATS[extension.toLowerCase()] || 'jpg';
}

function subtitleFormat(url) {
  return /\.srt$/i.test(pathOf(url)) ? 'srt' : 'vtt';
}

/** A video's quality label: its shorter side ("720p" for 1280×720 and for 720×1280). */
function qualityOf({ width = 0, height = 0, quality = '' }) {
  if (text(quality, 20)) return text(quality, 20);
  const side = width && height ? Math.min(width, height) : height;
  return side ? `${side}p` : 'video';
}

/** The parts of a DASH manifest that are single files (BaseURL): { videos, audios, protected }; DRM sets are left out. */
function manifestOf(xml, base) {
  const videos = [], audios = [];
  let locked = false;
  if (typeof xml !== 'string') return { videos, audios, protected: false };
  const attribute = (attributes, name) => decodeEntities((new RegExp(`\\b${name}="([^"]*)"`).exec(attributes) || [])[1] || '');
  for (const [, setAttributes, setBody] of xml.matchAll(/<AdaptationSet\b([^>]*)>([\s\S]*?)<\/AdaptationSet>/g)) {
    if (/<ContentProtection\b/.test(setBody)) {
      locked = true;
      continue;
    }
    const setBase = (/^\s*<BaseURL>([^<]+)<\/BaseURL>/.exec(setBody.replace(/<Representation\b[\s\S]*?(?:\/>|<\/Representation>)/g, '')) || [])[1] || '';
    for (const [, attributes, body = ''] of setBody.matchAll(/<Representation\b([^>]*?)(?:\/>|>([\s\S]*?)<\/Representation>)/g)) {
      const mime = attribute(attributes, 'mimeType') || attribute(setAttributes, 'mimeType');
      const type = attribute(setAttributes, 'contentType') || mime.split('/')[0];
      const url = absoluteUrl(decodeEntities(((/<BaseURL>([^<]+)<\/BaseURL>/.exec(body) || [])[1] || setBase).trim()), base);
      if (!url) continue;
      const codec = codecName(attribute(attributes, 'codecs') || attribute(setAttributes, 'codecs'));
      const bandwidth = number(attribute(attributes, 'bandwidth'));
      const size = number(attribute(attributes, 'FBContentLength'));
      if (type === 'audio') audios.push({ url, format: /webm/.test(mime) ? 'webm' : 'm4a', codec, bandwidth, size });
      else if (type === 'video') {
        const height = number(attribute(attributes, 'height')), width = number(attribute(attributes, 'width'));
        const label = attribute(attributes, 'FBQualityLabel');
        videos.push({ url, format: /webm/.test(mime) ? 'webm' : 'mp4', codec, bandwidth, size, height, width, quality: qualityOf({ width, height, quality: label }) });
      }
    }
  }
  return { videos, audios, protected: locked };
}

/** The best sound track (the most bits). */
const bestAudio = (audios) => audios.filter((audio) => webUrl(audio.url)).sort((first, second) => (second.bandwidth || 0) - (first.bandwidth || 0))[0] || null;

/** Picture-only files with the best sound to join them with (or marked videoOnly when there is none). */
function withAudio(videos, audios) {
  const audio = bestAudio(audios);
  return videos.map((video) => (audio ? { ...video, audio: { url: audio.url, format: audio.format, size: audio.size || 0 } } : { ...video, videoOnly: true }));
}

/** row(suffix, fields): an Item of this video. */
function rowMaker({ provider, id, title = '', thumbnail = '', duration = 0, headers = null }) {
  const common = {
    provider, ...(title ? { title } : {}), ...(webUrl(thumbnail) ? { thumbnail } : {}), ...(duration ? { duration } : {}), ...(headers ? { headers: { ...headers } } : {}),
    sources: ['site'],
  };
  return (suffix, fields) => ({ key: `${provider}:${id}:${suffix}`, ...common, ...fields });
}

/**
 * One video's rows. versions: [{ url, format, height, width, codec, size, bandwidth, quality?, audio?, videoOnly? }], one row per quality
 * (the others of that quality its variants: with sound first, then H.264, then the most bits); stream: { url, format, live? }, a row when
 * there is no file; audios: [{ url, format, codec, bandwidth, size }], the best one a row; subtitles: [{ url, format, language, label?,
 * automatic? }]; images: [{ url, width, height }].
 */
function mediaRows(video, { versions = [], stream = null, audios = [], subtitles = [], images = [] }) {
  const row = rowMaker(video);
  const duration = video.duration || 0;
  const rows = [];
  const groups = new Map();
  for (const version of versions) {
    if (!webUrl(version.url)) continue;
    const quality = qualityOf(version);
    if (!groups.has(quality)) groups.set(quality, []);
    groups.get(quality).push({ ...version, quality });
  }
  const level = (quality, versions) => parseInt(quality, 10) || Math.max(0, ...versions.map((version) => version.height || 0));
  const rank = (codec) => (Object.hasOwn(CODEC_RANKS, codec) ? CODEC_RANKS[codec] : 9);
  for (const [quality, group] of [...groups].sort((first, second) => level(...second) - level(...first))) {
    group.sort((first, second) => Number(!!first.videoOnly) - Number(!!second.videoOnly) || rank(first.codec) - rank(second.codec) || (second.bandwidth || 0) - (first.bandwidth || 0));
    const [main] = group;
    const estimate = !main.size && main.bandwidth && duration ? Math.round((main.bandwidth * duration) / 8) : 0;
    const variants = group.map(({ url, format, height = 0, width = 0, codec = '', size = 0, bandwidth = 0, audio, videoOnly }) => ({
      url, format, height, width, ...(codec ? { codec } : {}), size, bandwidth, quality, ...(audio ? { audio } : {}), ...(videoOnly ? { videoOnly } : {}),
    }));
    rows.push(row(quality, {
      kind: 'video', url: main.url, format: main.format, height: main.height || 0, width: main.width || 0, quality, size: main.size || estimate,
      ...(estimate ? { estimated: true } : {}), ...(main.codec ? { codec: main.codec } : {}), ...(main.audio ? { audio: main.audio } : {}),
      ...(main.videoOnly ? { videoOnly: true } : {}), ...(variants.length > 1 ? { variants } : {}),
    }));
  }
  if (!rows.length && stream && webUrl(stream.url)) rows.push(row(stream.format, { kind: 'video', url: stream.url, format: stream.format, ...(stream.live ? { live: true } : {}) }));
  const audio = bestAudio(audios);
  if (audio) {
    const kilobits = Math.round((audio.bandwidth || 0) / 1000);
    const estimate = !audio.size && audio.bandwidth && duration ? Math.round((audio.bandwidth * duration) / 8) : 0;
    rows.push(row('audio', {
      kind: 'audio', url: audio.url, format: audio.format, size: audio.size || estimate, ...(estimate ? { estimated: true } : {}), ...(audio.codec ? { codec: audio.codec } : {}),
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

// ---------------------------------------------------------------------------------------------------------- VK
/** al_video.php's answer: the player's parameters, or null (an error, a login wall). */
function vkPlayer(body) {
  const data = jsonAt(body, body.indexOf('{'));
  const payload = data && data.payload;
  if (!Array.isArray(payload) || Number(payload[0]) !== 0 || !Array.isArray(payload[1])) return null;
  const options = payload[1].find((part) => part && typeof part === 'object' && part.player);
  const params = options && options.player && Array.isArray(options.player.params) && options.player.params[0];
  if (!params) return null;
  const details = options.mvData || {};
  return { params, title: details.title || params.md_title, duration: details.duration || params.duration };
}

async function vk(target, context) {
  const { id } = target;
  const body = new URLSearchParams({ act: 'show', al: '1', video: id, ...(target.list ? { list: target.list } : {}) }).toString();
  const headers = { 'Content-Type': FORM, 'X-Requested-With': 'XMLHttpRequest' };
  const answer = await answerOf(context.fetch, 'https://vk.com/al_video.php?act=show', {
    method: 'POST', body, headers: { ...headers, Origin: 'https://vk.com', Referer: `https://vk.com/video${id}` }, credentials: 'include',
  });
  let player = answer.ok ? vkPlayer(answer.text) : null;
  const frameUrl = siteFrame(target, context.pageUrl, SITES.vk);
  if (!player && frameUrl && typeof context.pageFetch === 'function') {
    // The page reads the answer as UTF-8, which it isn't: its own title stands in for a broken one.
    const inPage = await answerOf(context.pageFetch, `${new URL(frameUrl).origin}/al_video.php?act=show`, { method: 'POST', body, headers, frameUrl });
    player = inPage.ok ? vkPlayer(inPage.text) : null;
    if (player && String(player.title).includes('\uFFFD')) player.title = target.title || '';
  }
  if (!player && target.hash) {
    const [owner, video] = id.split('_');
    const embed = await answerOf(context.fetch, `https://vk.com/video_ext.php?oid=${owner}&id=${video}&hash=${target.hash}`, { credentials: 'include' });
    const found = embed.ok && /var\s+playerParams\s*=\s*(\{.+?\})\s*;\s*\n/.exec(embed.text);
    const params = found && jsonOf(found[1]);
    if (params && Array.isArray(params.params) && params.params[0]) player = { params: params.params[0], title: params.params[0].md_title, duration: params.params[0].duration };
  }
  if (!player) return { items: [] };
  const { params } = player;
  const ratio = number(params.aspect_ratio);
  const versions = VK_HEIGHTS.map((height) => ({ height, url: webUrl(params[`url${height}`]) || webUrl(params[`cache${height}`]) }))
    .filter((version) => version.url)
    .map(({ height, url }) => ({ url, format: 'mp4', height, width: ratio >= 1 ? Math.round(height * ratio) : 0, codec: 'h264', quality: `${height}p` }));
  const live = !!params.live;
  const subtitles = (Array.isArray(params.subs) ? params.subs : []).map((subtitle) => ({
    url: webUrl(subtitle.url), language: text(subtitle.lang, 20), label: text(subtitle.title), automatic: !!subtitle.is_auto,
  }));
  const video = {
    provider: 'vk', id, title: decodeEntities(text(player.title)).trim(), thumbnail: webUrl(params.jpg) || webUrl(params.first_frame_800), duration: live ? 0 : number(player.duration),
  };
  return { items: mediaRows(video, { versions, stream: { url: webUrl(params.hls_live) || webUrl(params.hls), format: 'hls', live }, subtitles }) };
}

// ---------------------------------------------------------------------------------------------------------- OK.ru
/** A page's player options (data-options) for this video: its metadata, or null. */
function okMetadata(html, id) {
  for (const [, , options] of html.matchAll(/data-options=(["'])(\{.+?\})\1/g)) {
    const raw = decodeEntities(options);
    if (!raw.includes(id)) continue;
    const flashvars = (jsonOf(raw) || {}).flashvars || {};
    const metadata = typeof flashvars.metadata === 'string' ? jsonOf(flashvars.metadata) : flashvars.metadata;
    if (metadata && typeof metadata === 'object') return { metadata };
    if (flashvars.metadataUrl) return { metadataUrl: decodeURIComponent(flashvars.metadataUrl), location: flashvars.location || '' };
  }
  return null;
}

async function ok(target, context) {
  const { id } = target;
  let found = null;
  for (const url of [`https://ok.ru/video/${id}`, `https://ok.ru/videoembed/${id}`]) {
    const answer = await answerOf(context.fetch, url, { credentials: 'include' });
    found = answer.ok ? okMetadata(answer.text, id) : null;
    if (found) break;
  }
  if (found && !found.metadata && webUrl(found.metadataUrl)) {
    const answer = await answerOf(context.fetch, found.metadataUrl, { method: 'POST', body: new URLSearchParams({ 'st.location': found.location }).toString(), headers: { 'Content-Type': FORM }, credentials: 'include' });
    found.metadata = answer.ok ? jsonOf(answer.text) : null;
  }
  const metadata = found && found.metadata;
  if (!metadata || metadata.paymentInfo || metadata.provider === 'USER_YOUTUBE') return { items: [] };
  const movie = metadata.movie || {};
  const versions = (Array.isArray(metadata.videos) ? metadata.videos : [])
    .filter((entry) => Object.hasOwn(OK_HEIGHTS, entry.name) && webUrl(entry.url))
    .map((entry) => ({ url: entry.url, format: 'mp4', height: OK_HEIGHTS[entry.name], quality: `${OK_HEIGHTS[entry.name]}p`, codec: 'h264' }));
  const live = webUrl(metadata.hlsMasterPlaylistUrl);
  const subtitles = (Array.isArray(movie.subtitleTracks) ? movie.subtitleTracks : []).map((track) => ({ url: absoluteUrl(track.url, 'https://ok.ru/'), format: 'vtt', language: text(track.language, 20) || 'en' }));
  const video = { provider: 'ok', id, title: text(movie.title), thumbnail: absoluteUrl(movie.poster, 'https://ok.ru/'), duration: live ? 0 : number(movie.duration) };
  const stream = { url: live || webUrl(metadata.hlsManifestUrl) || webUrl(metadata.ondemandHls), format: 'hls', live: !!live };
  return { items: mediaRows(video, { versions, stream, subtitles }) };
}

// ---------------------------------------------------------------------------------------------------------- Dzen
function dzenData(html) {
  const response = jsonAfter(html, '"videoMetaResponse":');
  const video = response && response.video;
  if (!video || !Array.isArray(video.streams)) return null;
  return {
    title: response.title, thumbnail: response.image, duration: video.duration, streams: video.streams,
    resolutions: (Array.isArray(video.resolutions) ? video.resolutions : []).map((entry) => ({ width: entry.width, height: entry.height, size: entry.sizeInBytes })),
  };
}

async function dzen(target, context) {
  const data = target.hint || await firstOf(sendersOf(target, context, SITES.dzen), target.url || `https://dzen.ru/video/watch/${target.id}`, {}, dzenData);
  if (!data) return { items: [] };
  const sizes = new Map((Array.isArray(data.resolutions) ? data.resolutions : []).map((entry) => [number(entry.height), entry]));
  const versions = [];
  let hls = '', dash = '';
  for (const stream of Array.isArray(data.streams) ? data.streams : []) {
    let url;
    try { url = new URL(stream); } catch { continue; }
    const type = url.searchParams.get('ct');
    if (type === '8' || /\.m3u8$/.test(url.pathname)) hls = hls || url.href;
    else if (type === '6' || /\.mpd$/.test(url.pathname)) dash = dash || url.href;
    else if (type === '0' && Object.hasOwn(OKCDN_HEIGHTS, url.searchParams.get('type'))) {
      url.searchParams.delete('dzen_dash');
      const height = OKCDN_HEIGHTS[url.searchParams.get('type')];
      const known = sizes.get(height) || {};
      versions.push({ url: url.href, format: 'mp4', height, width: number(known.width), size: number(known.size), codec: 'h264', quality: `${height}p` });
    }
  }
  const video = { provider: 'dzen', id: target.id, title: text(data.title), thumbnail: webUrl(data.thumbnail), duration: number(data.duration) };
  return { items: mediaRows(video, { versions, stream: hls ? { url: hls, format: 'hls' } : dash ? { url: dash, format: 'dash' } : null }) };
}

// ---------------------------------------------------------------------------------------------------------- Yandex
async function yandexvideo(target, context) {
  const answer = await answerOf(context.fetch, `https://frontend.vh.yandex.ru/v23/player/${target.id}.json?stream_options=hires&disable_trackings=1`);
  const content = answer.ok && (jsonOf(answer.text) || {}).content;
  if (!content) return { items: [] };
  const urls = [...(Array.isArray(content.streams) ? content.streams : []).map((stream) => stream && stream.url), content.content_url].map(webUrl).filter(Boolean);
  const versions = [];
  let hls = '', dash = '';
  for (const url of urls) {
    const path = pathOf(url);
    if (/\.m3u8$/.test(path)) hls = hls || url;
    else if (/\.mpd$/.test(path)) dash = dash || url;
    else if (/\.(?:mp4|webm)$/.test(path)) versions.push({ url, format: path.endsWith('.webm') ? 'webm' : 'mp4' });
  }
  const video = { provider: 'yandexvideo', id: target.id, title: text(content.title) || text(content.computed_title), thumbnail: absoluteUrl(content.thumbnail, 'https://yandex.ru/'), duration: number(content.duration) };
  return { items: mediaRows(video, { versions, stream: hls ? { url: hls, format: 'hls' } : dash ? { url: dash, format: 'dash' } : null }) };
}

async function yandexdisk(target, context) {
  const query = new URLSearchParams({ public_key: target.url, limit: '200', ...(target.path ? { path: target.path } : {}) });
  const answer = await answerOf(context.fetch, `https://cloud-api.yandex.net/v1/disk/public/resources?${query}`);
  const resource = answer.ok && jsonOf(answer.text);
  if (!resource || typeof resource !== 'object') return { items: [] };
  const files = resource.type === 'dir' ? ((resource._embedded && resource._embedded.items) || []) : [resource];
  const items = [];
  for (const file of files) {
    const kind = file && file.type === 'file' && MEDIA_TYPES[file.media_type];
    if (!kind) continue;
    let url = webUrl(file.file);
    if (!url && resource.type !== 'dir') {
      const download = await answerOf(context.fetch, `https://cloud-api.yandex.net/v1/disk/public/resources/download?${new URLSearchParams({ public_key: target.url, ...(target.path ? { path: target.path } : {}) })}`);
      url = webUrl(((download.ok && jsonOf(download.text)) || {}).href);
    }
    const name = text(file.name, 250);
    const extension = (/\.([a-z0-9]{1,8})$/i.exec(name) || [])[1] || '';
    const format = extension.toLowerCase() || (/\/([a-z0-9]{1,8})$/.exec(text(file.mime_type, 100)) || [])[1] || '';
    if (!url || !format) continue;
    items.push({
      key: `yandexdisk:${target.id}:${text(file.path, 250) || name}`, provider: 'yandexdisk', kind, url, format, title: extension ? name.slice(0, -extension.length - 1) : name,
      size: number(file.size), ...(webUrl(file.preview) ? { thumbnail: file.preview } : {}), sources: ['site'],
    });
  }
  return { items };
}

// ---------------------------------------------------------------------------------------------------------- Facebook
/** A Facebook video object's parts (the same shape pageHints() gives), or null. */
function facebookFields(value) {
  const delivery = value.videoDeliveryLegacyFields && typeof value.videoDeliveryLegacyFields === 'object' ? value.videoDeliveryLegacyFields : value;
  const pick = (...names) => {
    for (const name of names) {
      const found = webUrl(delivery[name]) || webUrl(value[name]);
      if (found) return found;
    }
    return '';
  };
  const id = text(value.video_id || value.id, 40);
  const sd = pick('browser_native_sd_url', 'playable_url', 'sd_src_no_ratelimit', 'sd_src');
  const hd = pick('browser_native_hd_url', 'playable_url_quality_hd', 'hd_src_no_ratelimit', 'hd_src');
  const manifest = pick('dash_manifest_url');
  const xml = [delivery.dash_manifest_xml_string, value.dash_manifest_xml_string, value.dash_manifest].find((entry) => typeof entry === 'string' && entry.includes('<MPD')) || '';
  if (!/^\d+$/.test(id) || !(sd || hd || manifest || xml)) return null;
  const thumbnail = (value.thumbnailImage && value.thumbnailImage.uri) || (value.preferred_thumbnail && value.preferred_thumbnail.image && value.preferred_thumbnail.image.uri);
  const locales = Array.isArray(value.video_available_captions_locales) ? value.video_available_captions_locales : [];
  const captions = locales.map((entry) => ({ url: webUrl(entry && entry.captions_url), language: text(entry && entry.locale, 20) })).filter((entry) => entry.url);
  const single = webUrl(value.captions_url) || webUrl(value.subtitles_src);
  if (!captions.length && single) captions.push({ url: single, language: '' });
  return {
    id, sd, hd, manifest, xml, title: text(value.title && value.title.text), thumbnail: webUrl(thumbnail), width: number(value.width || value.original_width),
    height: number(value.height || value.original_height), duration: number(value.length_in_second) || number(value.playable_duration_in_ms) / 1000, captions,
  };
}

/** Every video a Facebook page's data describes: id -> parts. */
function facebookVideos(html) {
  const videos = new Map();
  const visit = (value, depth) => {
    if (!value || typeof value !== 'object' || depth > 80) return;
    if (Array.isArray(value)) {
      for (const entry of value) visit(entry, depth + 1);
      return;
    }
    const found = facebookFields(value);
    if (found) {
      const kept = videos.get(found.id) || {};
      for (const [name, entry] of Object.entries(found)) if (!kept[name] || (Array.isArray(kept[name]) && !kept[name].length)) kept[name] = entry;
      videos.set(found.id, kept);
    }
    for (const name in value) visit(value[name], depth + 1);
  };
  for (const [, body] of html.matchAll(/<script\b[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/g)) {
    if (/browser_native|playable_url|dash_manifest|hd_src|sd_src/.test(body)) visit(jsonOf(body), 0);
  }
  for (let index = html.indexOf('"videoData":['); index >= 0; index = html.indexOf('"videoData":[', index + 13)) visit(jsonAt(html, index + 12), 0);
  return videos;
}

async function facebook(target, context) {
  let video = target.hint && (target.hint.sd || target.hint.hd || target.hint.manifest || target.hint.xml) ? target.hint : null;
  let pageTitle = '';
  if (!video) {
    const url = target.url || `https://www.facebook.com/watch/?v=${target.id}`;
    const found = await firstOf(sendersOf(target, context, SITES.facebook), url, {}, (html) => {
      const videos = facebookVideos(html);
      const chosen = videos.get(target.id) || (/^\d+$/.test(target.id) ? null : videos.values().next().value);
      return chosen ? { chosen, html } : null;
    });
    if (!found) return { items: [] };
    video = found.chosen;
    const meta = /<meta\b[^>]*property="og:title"[^>]*content="([^"]*)"/.exec(found.html);
    pageTitle = meta ? decodeEntities(meta[1]) : '';
  }
  const id = /^\d+$/.test(video.id || '') ? video.id : target.id;
  const base = { provider: 'facebook', id, title: text(video.title) || text(pageTitle), thumbnail: webUrl(video.thumbnail), duration: Math.round(number(video.duration)) };
  const manifest = manifestOf(video.xml, 'https://www.facebook.com/');
  const versions = withAudio(manifest.videos, manifest.audios);
  const sized = { width: number(video.width), height: number(video.height) };
  // The HD file is the video's own size (with sound, it goes first in that row); the SD one is listed only without DASH files.
  if (webUrl(video.hd)) versions.push({ url: video.hd, format: 'mp4', ...sized, quality: sized.height ? '' : 'hd' });
  if (webUrl(video.sd) && !manifest.videos.length) versions.push({ url: video.sd, format: 'mp4', quality: 'sd' });
  const subtitles = (Array.isArray(video.captions) ? video.captions : []).map((caption) => ({ url: webUrl(caption.url), language: text(caption.language, 20) || 'en' }));
  const items = mediaRows(base, { versions, stream: webUrl(video.manifest) ? { url: video.manifest, format: 'dash' } : null, audios: manifest.audios, subtitles });
  return items.length ? { items } : { items: [], ...(manifest.protected ? { protected: true } : {}) };
}

// ---------------------------------------------------------------------------------------------------------- Instagram
function instagramKey(code) {
  let key = 0n;
  for (const character of code.slice(0, 11)) key = key * 64n + BigInt(SHORTCODE_ALPHABET.indexOf(character));
  return key.toString();
}

function instagramRows(media, code) {
  const caption = text(media.caption && media.caption.text, 2000).split('\n').map((line) => line.trim()).find(Boolean) || '';
  const title = caption.slice(0, 100) || code;
  const entries = media.media_type === 8 && Array.isArray(media.carousel_media) ? media.carousel_media : [media];
  return entries.flatMap((entry, index) => {
    const many = entries.length > 1;
    const candidates = ((entry.image_versions2 && entry.image_versions2.candidates) || []).filter((candidate) => webUrl(candidate.url));
    const picture = candidates.sort((first, second) => (second.width || 0) - (first.width || 0))[0];
    const video = { provider: 'instagram', id: many ? `${code}:${index + 1}` : code, title: many ? `${title} ${index + 1}` : title, thumbnail: picture ? picture.url : '', duration: Math.round(number(entry.video_duration)) };
    if (!Array.isArray(entry.video_versions) || !entry.video_versions.length) return picture ? mediaRows(video, { images: [picture] }) : [];
    const known = new Set();
    const progressive = entry.video_versions.filter((version) => webUrl(version.url) && !known.has(version.url) && known.add(version.url))
      .map((version) => ({ url: version.url, format: 'mp4', width: number(version.width) || number(entry.original_width), height: number(version.height) || number(entry.original_height), codec: 'h264' }));
    const manifest = manifestOf(entry.video_dash_manifest, 'https://www.instagram.com/');
    return mediaRows(video, { versions: [...progressive, ...withAudio(manifest.videos, manifest.audios)], audios: manifest.audios });
  });
}

async function instagram(target, context) {
  const code = target.id;
  const key = instagramKey(code);
  const senders = sendersOf(target, context, SITES.instagram);
  let media = await firstOf(senders, `https://www.instagram.com/api/v1/media/${key}/info/`, { headers: { ...INSTAGRAM_HEADERS, Accept: '*/*' } }, (body) => {
    const items = (jsonOf(body) || {}).items;
    return Array.isArray(items) && items[0];
  });
  for (const send of media ? [] : senders) {
    let lsd = target.lsd;
    if (!lsd) {
      const page = await answerOf(send, `https://www.instagram.com/p/${code}/`);
      lsd = (/"LSD",\[\],\{"token":"([\w-]+)"/.exec(page.text) || [])[1];
    }
    if (!lsd) continue;
    const body = new URLSearchParams({ lsd, fb_api_caller_class: 'RelayModern', fb_api_req_friendly_name: INSTAGRAM_QUERY, variables: JSON.stringify({ media_id: key }), doc_id: INSTAGRAM_DOCUMENT }).toString();
    const answer = await answerOf(send, 'https://www.instagram.com/api/graphql', {
      method: 'POST', body, headers: { ...INSTAGRAM_HEADERS, 'Content-Type': FORM, 'X-FB-LSD': lsd, 'X-FB-Friendly-Name': INSTAGRAM_QUERY, 'X-Requested-With': 'XMLHttpRequest' },
    });
    const found = answer.ok && jsonOf(answer.text);
    media = found && found.data && found.data.xig_polaris_media && found.data.xig_polaris_media.if_not_gated_logged_out;
    if (media) break;
  }
  return { items: media ? instagramRows(media, code) : [] };
}

// ---------------------------------------------------------------------------------------------------------- X / Twitter
/** The token the embed's syndication API asks for (as the embed computes it). */
function twitterToken(id) {
  return ((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, '');
}

async function twitter(target, context) {
  const answer = await answerOf(context.fetch, `https://cdn.syndication.twimg.com/tweet-result?id=${target.id}&token=${twitterToken(target.id)}&lang=en`);
  const tweet = answer.ok && jsonOf(answer.text);
  if (!tweet || tweet.__typename === 'TweetTombstone' || !Array.isArray(tweet.mediaDetails)) return { items: [] };
  const words = text(tweet.text, 1000).replace(/\s*https:\/\/t\.co\/\w+/g, '').replace(/\s+/g, ' ').trim();
  const author = text(tweet.user && tweet.user.name);
  const title = [author, words].filter(Boolean).join(' - ').slice(0, 150);
  const media = tweet.mediaDetails;
  const items = media.flatMap((entry, index) => {
    const many = media.length > 1;
    const video = { provider: 'twitter', id: many ? `${target.id}:${index + 1}` : target.id, title: many ? `${title} ${index + 1}` : title, thumbnail: webUrl(entry.media_url_https) };
    const original = entry.original_info || {};
    if (entry.type === 'photo') {
      const url = webUrl(entry.media_url_https);
      return url ? mediaRows(video, { images: [{ url: `${url}?name=orig`, width: number(original.width), height: number(original.height) }] }) : [];
    }
    const information = entry.video_info || {};
    const variants = Array.isArray(information.variants) ? information.variants : [];
    const versions = variants.filter((variant) => variant.content_type === 'video/mp4' && webUrl(variant.url)).map((variant) => {
      const size = /\/(\d+)x(\d+)\//.exec(pathOf(variant.url));
      return {
        url: variant.url, format: 'mp4', codec: 'h264', bandwidth: number(variant.bitrate),
        width: size ? Number(size[1]) : number(original.width), height: size ? Number(size[2]) : number(original.height),
      };
    });
    const hls = variants.find((variant) => /mpegurl/i.test(variant.content_type || '') && webUrl(variant.url));
    return mediaRows({ ...video, duration: Math.round(number(information.duration_millis) / 1000) }, { versions, stream: hls ? { url: hls.url, format: 'hls' } : null });
  });
  return { items };
}

// ---------------------------------------------------------------------------------------------------------- TikTok
function tiktokItem(html) {
  const found = /<script\b[^>]*id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/.exec(html);
  const scope = found && (jsonOf(found[1]) || {}).__DEFAULT_SCOPE__;
  const detail = scope && scope['webapp.video-detail'];
  return detail && detail.statusCode === 0 && detail.itemInfo && detail.itemInfo.itemStruct ? detail.itemInfo.itemStruct : null;
}

async function tiktok(target, context) {
  const page = `https://www.tiktok.com/@${target.user || '_'}/video/${target.id}`;
  const item = (target.hint && target.hint.item) || await firstOf(sendersOf(target, context, SITES.tiktok), page, {}, (html) => {
    const found = tiktokItem(html);
    return found && String(found.id) === target.id ? found : null;
  });
  if (!item) return { items: [] };
  const video = item.video || {};
  const music = item.music || {};
  const base = {
    provider: 'tiktok', id: target.id, title: text(item.desc, 150) || text(music.title) || target.id, thumbnail: webUrl(video.cover) || webUrl(video.originCover),
    duration: number(video.duration), headers: TIKTOK_HEADERS,
  };
  const versions = (Array.isArray(video.bitrateInfo) ? video.bitrateInfo : []).map((entry) => {
    const play = entry.PlayAddr || {};
    const codec = codecName(entry.CodecType);
    const url = webUrl((play.UrlList || [])[0]);
    return url && (codec === 'h264' || codec === 'h265') ? {
      url, format: 'mp4', codec, width: number(play.Width) || number(video.width), height: number(play.Height) || number(video.height), size: number(play.DataSize), bandwidth: number(entry.Bitrate),
    } : null;
  }).filter(Boolean);
  if (!versions.length && webUrl(video.playAddr)) versions.push({ url: video.playAddr, format: 'mp4', width: number(video.width), height: number(video.height) });
  const images = ((item.imagePost && item.imagePost.images) || []).map((image) => ({
    url: webUrl(((image.imageURL && image.imageURL.urlList) || [])[0]), width: number(image.imageWidth), height: number(image.imageHeight),
  }));
  const subtitles = (Array.isArray(video.subtitleInfos) ? video.subtitleInfos : []).filter((entry) => entry.Format === 'webvtt').map((entry) => {
    const language = text(entry.LanguageCodeName, 20);
    return { url: webUrl(entry.Url), format: 'vtt', language, label: languageName(language.split('-')[0]) };
  });
  const sound = webUrl(music.playUrl) ? [{ url: music.playUrl, format: 'mp3', codec: 'mp3' }] : [];
  return { items: mediaRows(base, { versions: images.length ? [] : versions, audios: sound, subtitles, images }) };
}

// ---------------------------------------------------------------------------------------------------------- Reddit
/** A v.redd.it video's rows: its DASH files paired with the sound, packaged files (with sound) first. */
async function redditVideo(context, video, { files = [], hls = '', fallback = '', captions = '' }) {
  const answer = await answerOf(context.fetch, `https://v.redd.it/${video.video}/DASHPlaylist.mpd`);
  const manifest = answer.ok ? manifestOf(answer.text, `https://v.redd.it/${video.video}/`) : { videos: [], audios: [] };
  const versions = [...files.map((file) => ({ ...file, format: 'mp4', codec: 'h264' })), ...withAudio(manifest.videos, manifest.audios)];
  if (!versions.length && !hls && webUrl(fallback)) versions.push({ url: fallback, format: 'mp4', videoOnly: true });
  return mediaRows(video, {
    versions, stream: webUrl(hls) ? { url: hls, format: 'hls' } : null, audios: manifest.audios, subtitles: webUrl(captions) ? [{ url: captions, language: 'en' }] : [],
  });
}

const redditVideoId = (url) => (/^https:\/\/v\.redd\.it\/([a-z0-9]+)/.exec(webUrl(url)) || [])[1] || '';

async function reddit(target, context) {
  if (target.video) return { items: await redditVideo(context, { provider: 'reddit', id: target.id, video: target.video }, {}) };
  const hint = target.hint;
  if (hint && redditVideoId(hint.src)) {
    const video = { provider: 'reddit', id: target.id, video: redditVideoId(hint.src), title: text(hint.title), thumbnail: webUrl(hint.thumbnail), duration: number(hint.duration) };
    return { items: await redditVideo(context, video, { files: Array.isArray(hint.files) ? hint.files : [], hls: hint.src, captions: hint.captions }) };
  }
  const listing = await firstOf(sendersOf(target, context, SITES.reddit), `https://www.reddit.com/comments/${target.id}/.json?raw_json=1`, {}, (body) => {
    const found = jsonOf(body);
    return Array.isArray(found) ? found : null;
  });
  const post = listing && listing[0] && listing[0].data && listing[0].data.children && listing[0].data.children[0] && listing[0].data.children[0].data;
  if (!post) return { items: [] };
  const source = !post.secure_media && !post.media && !post.media_metadata && Array.isArray(post.crosspost_parent_list) && post.crosspost_parent_list[0] ? post.crosspost_parent_list[0] : post;
  const base = { provider: 'reddit', id: target.id, title: text(decodeEntities(source.title || post.title), 150), thumbnail: webUrl(source.thumbnail) };
  const player = (source.secure_media && source.secure_media.reddit_video) || (source.media && source.media.reddit_video);
  if (player) {
    const video = redditVideoId(player.dash_url) || redditVideoId(player.fallback_url) || redditVideoId(source.url);
    if (video) return { items: await redditVideo(context, { ...base, video, duration: number(player.duration) }, { hls: player.hls_url, fallback: player.fallback_url }) };
  }
  if (source.media_metadata && typeof source.media_metadata === 'object') {
    const order = ((source.gallery_data && source.gallery_data.items) || []).map((entry) => entry.media_id);
    const names = order.length ? order : Object.keys(source.media_metadata);
    const images = names.map((name) => source.media_metadata[name]).filter((entry) => entry && entry.status === 'valid' && entry.s).map((entry) => ({
      url: webUrl(decodeEntities(entry.s.u || entry.s.gif || '')), width: number(entry.s.x), height: number(entry.s.y),
    }));
    return { items: mediaRows(base, { images }) };
  }
  if (/^https:\/\/i\.redd\.it\//.test(webUrl(source.url))) {
    const picture = ((source.preview && source.preview.images) || [])[0];
    const size = (picture && picture.source) || {};
    return { items: mediaRows(base, { images: [{ url: source.url, width: number(size.width), height: number(size.height) }] }) };
  }
  return { items: [] };
}

// ---------------------------------------------------------------------------------------------------------- Bilibili
function bilibiliData(html, page) {
  const play = jsonAfter(html, 'window.__playinfo__=');
  const state = jsonAfter(html, 'window.__INITIAL_STATE__=');
  const dash = play && play.data && play.data.dash;
  const data = state && state.videoData;
  if (!dash || !data || !Array.isArray(dash.video)) return null;
  const part = Array.isArray(data.pages) ? data.pages[page - 1] : null;
  const cid = String((part && part.cid) || data.cid);
  if (!dash.video.some((entry) => String(entry.baseUrl || entry.base_url).includes(cid))) return null;
  const stream = (entry) => ({ url: entry.baseUrl || entry.base_url, bandwidth: entry.bandwidth, codecs: entry.codecs, width: entry.width, height: entry.height });
  return {
    title: text(data.title) + (part && data.pages.length > 1 && part.part ? ` - ${text(part.part)}` : ''), thumbnail: String(data.pic || '').replace(/^http:/, 'https:'),
    duration: dash.duration, video: dash.video.map(stream), audio: (Array.isArray(dash.audio) ? dash.audio : []).map(stream),
  };
}

async function bilibili(target, context) {
  const page = number(target.page) || 1;
  const address = `https://www.bilibili.com/video/${target.video}/${page > 1 ? `?p=${page}` : ''}`;
  const data = target.hint || await firstOf(sendersOf(target, context, SITES.bilibili), address, {}, (html) => bilibiliData(html, page));
  if (!data) return { items: [] };
  const stream = (entry) => ({ url: webUrl(entry.url), codec: codecName(entry.codecs), bandwidth: number(entry.bandwidth), width: number(entry.width), height: number(entry.height) });
  const audios = (Array.isArray(data.audio) ? data.audio : []).map((entry) => ({ ...stream(entry), format: 'm4a' }));
  const videos = (Array.isArray(data.video) ? data.video : []).map((entry) => ({ ...stream(entry), format: 'mp4' }));
  const video = { provider: 'bilibili', id: target.id, title: text(data.title), thumbnail: webUrl(data.thumbnail), duration: number(data.duration), headers: BILIBILI_HEADERS };
  return { items: mediaRows(video, { versions: withAudio(videos, audios), audios }) };
}

const RESOLVERS = Object.freeze({ vk, ok, dzen, yandexvideo, yandexdisk, facebook, instagram, twitter, tiktok, reddit, bilibili });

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
