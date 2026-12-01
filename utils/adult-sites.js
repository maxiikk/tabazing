// Adult video sites for the media downloader (utils/media-sites.js), read the way yt-dlp's extractors read them:
// Pornhub (and Thumbzilla), YouPorn, RedTube and Tube8 (Aylo's player and its mediaDefinitions), XVideos and XNXX (html5player),
// xHamster (xplayerSettings, its sources ciphered), SpankBang (stream_data), Eporner (its /xhr/video API), YouJizz (encodings)
// and the KVS player (Kernel Video Sharing, on any site: flashvars, its function/0/ addresses unscrambled with license_code).
//   - one row per quality (the other files of that quality are its variants); an HLS master is a row when no quality has its own;
//   - a pasted address works too: the page is read like yt-dlp reads it (from inside the tab when it is on that site).
// `fetch` and `pageFetch` are passed in (the background's own; the tests give fake ones). No chrome.*.

const TARGETS_MAX = 20;
const TEXT_MAX = 8 * 1024 * 1024;
const DEFINITIONS_MAX = 40;
const LISTS_MAX = 4;
const FORM = 'application/x-www-form-urlencoded';
const KVS_HASH_LENGTH = 32;
const CODEC_RANKS = Object.freeze({ h264: 0, av1: 1 });
const SITES = Object.freeze({
  pornhub: /(?:^|\.)pornhub(?:premium)?\.(?:com|net|org)$/,
  thumbzilla: /^(?:www\.)?thumbzilla\.com$/,
  youporn: /^(?:www\.)?youporn\.com$/,
  redtube: /^(?:\w+\.)?redtube\.com(?:\.br)?$/,
  tube8: /^(?:www\.)?tube8\.com$/,
  xvideos: /^(?:[^/]+\.)?xvideos2?\.com$|^(?:www\.)?xvideos\.es$/,
  xnxx: /^(?:video|www)\.xnxx3?\.com$/,
  xhamster: /(?:^|\.)(?:xhamster\d*\.(?:com|one|desi)|xhms\.pro|xhday\.com|xhvid\.com)$/,
  spankbang: /(?:^|\.)spankbang\.com$/,
  eporner: /^(?:www\.)?eporner\.com$/,
  youjizz: /^(?:\w+\.)?youjizz\.com$/,
});

// ------------------------------------------------------------------------------------------------------- in the page
/** Runs in the web page (every frame, world MAIN): the players' data these sites put in their pages. Never throws. */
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
  const address = (value) => {
    if (typeof value !== 'string' || !value || value.length > 4000) return '';
    try {
      const url = new URL(value, location.href).href;
      return /^https?:\/\//.test(url) ? url : '';
    } catch { return ''; }
  };
  const meta = (name) => {
    const element = document.querySelector(`meta[property="${name}"], meta[name="${name}"], meta[itemprop="${name}"]`);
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
  const scripts = () => [...document.scripts].map((script) => script.textContent || '').filter(Boolean);
  const host = location.hostname;

  if (/(?:^|\.)pornhub(?:premium)?\.(?:com|net|org)$|^(?:www\.)?(?:thumbzilla|youporn|tube8)\.com$|^(?:\w+\.)?redtube\.com(?:\.br)?$/.test(host)) attempt(() => {
    const provider = /youporn/.test(host) ? 'youporn' : /redtube/.test(host) ? 'redtube' : /tube8/.test(host) ? 'tube8' : 'pornhub';
    let player = null;
    for (const name of Object.keys(window)) {
      if (/^flashvars(?:_\d+)?$/.test(name) && window[name] && Array.isArray(window[name].mediaDefinitions)) { player = window[name]; break; }
    }
    let definitions = player ? player.mediaDefinitions : null;
    const visit = (value, depth) => {
      if (definitions || !value || typeof value !== 'object' || depth > 4) return;
      const found = value.mediaDefinitions || value.mediaDefinition;
      if (Array.isArray(found)) { definitions = found; return; }
      for (const name of Object.keys(value).slice(0, 100)) visit(value[name], depth + 1);
    };
    attempt(() => visit(window.page_params, 0));
    let playervars = null;
    for (const text of definitions ? [] : scripts()) {
      const marker = /\bplayervars\s*:\s*\{|["']?mediaDefinitions?["']?\s*:\s*\[/.exec(text);
      if (!marker) continue;
      attempt(() => {
        const found = objectAt(text, marker.index + marker[0].length - 1);
        if (Array.isArray(found)) definitions = found;
        else if (found && Array.isArray(found.mediaDefinitions)) { playervars = found; definitions = found.mediaDefinitions; }
      });
      if (definitions) break;
    }
    if (!Array.isArray(definitions) || !definitions.length) return;
    const details = player || playervars || {};
    const quality = (value) => (typeof value === 'string' || typeof value === 'number' ? string(value, 10) : Array.isArray(value) ? [] : '');
    add({
      provider, title: meta('twitter:title') || meta('og:title') || string(details.video_title || details.title), thumbnail: address(details.image_url) || meta('og:image'),
      duration: Number(details.video_duration || details.duration) || Number(meta('video:duration')) || 0, subtitle: address(details.closedCaptionsFile),
      definitions: definitions.slice(0, 40).filter((definition) => definition && typeof definition === 'object').map((definition) => ({
        format: string(definition.format, 10), videoUrl: address(definition.videoUrl), quality: quality(definition.quality), height: Number(definition.height) || 0, videoSize: Number(definition.videoSize) || 0,
      })).filter((definition) => definition.videoUrl),
    });
  });

  if (/^(?:[^/]+\.)?xvideos2?\.com$|^(?:www\.)?xvideos\.es$|^(?:video|www)\.xnxx3?\.com$/.test(host)) attempt(() => {
    const found = { low: '', high: '', hls: '', title: '', thumbnail: '' };
    const player = window.html5player && typeof window.html5player === 'object' ? window.html5player : {};
    for (const [name, field] of [['url_low', 'low'], ['url_high', 'high'], ['url_hls', 'hls'], ['video_title', 'title']]) {
      if (typeof player[name] === 'string') found[field] = player[name];
    }
    for (const text of scripts()) {
      for (const [, call, , value] of text.matchAll(/setVideo(UrlLow|UrlHigh|HLS|Title)\s*\(\s*(["'])((?:(?!\2).)+)\2/g)) {
        const field = { UrlLow: 'low', UrlHigh: 'high', HLS: 'hls', Title: 'title' }[call];
        found[field] = found[field] || value;
      }
      const thumbnail = /setThumbUrl169\s*\(\s*(["'])((?:(?!\1).)+)\1/.exec(text);
      if (thumbnail) found.thumbnail = found.thumbnail || thumbnail[2];
    }
    const low = address(found.low), high = address(found.high), hls = address(found.hls);
    if (!low && !high && !hls) return;
    add({
      provider: /xnxx/.test(host) ? 'xnxx' : 'xvideos', title: meta('og:title') || string(found.title), thumbnail: meta('og:image') || address(found.thumbnail),
      duration: Number(meta('og:duration')) || 0, low, high, hls,
    });
  });

  if (/(?:^|\.)(?:xhamster\d*\.(?:com|one|desi)|xhms\.pro|xhday\.com|xhvid\.com)$/.test(host)) attempt(() => {
    const initials = window.initials;
    const sources = initials && initials.xplayerSettings && initials.xplayerSettings.sources;
    if (!sources || typeof sources !== 'object') return;
    const video = initials.videoModel || {};
    const standard = {};
    for (const [codec, list] of Object.entries(sources.standard || {}).slice(0, 4)) {
      if (!Array.isArray(list)) continue;
      standard[string(codec, 20)] = list.slice(0, 10).filter((entry) => entry && typeof entry === 'object')
        .map((entry) => ({ quality: string(entry.quality, 20), label: string(entry.label, 20), url: string(entry.url, 4000), fallback: string(entry.fallback, 4000) }));
    }
    const hls = sources.hls && typeof sources.hls === 'object' ? { url: string(sources.hls.url, 4000), fallback: string(sources.hls.fallback, 4000) } : {};
    add({ provider: 'xhamster', title: string(video.title), thumbnail: address(video.thumbURL), duration: Number(video.duration) || 0, sources: { hls, standard } });
  });

  if (/(?:^|\.)spankbang\.com$/.test(host)) attempt(() => {
    const data = window.stream_data;
    if (!data || typeof data !== 'object') return;
    const streams = {};
    for (const [name, value] of Object.entries(data).slice(0, 30)) {
      const url = address(Array.isArray(value) ? value[0] : value);
      if (url && /^[\w-]{1,20}$/.test(name)) streams[name] = url;
    }
    if (!Object.keys(streams).length) return;
    const heading = document.querySelector('h1[title]');
    add({ provider: 'spankbang', title: (heading && string(heading.getAttribute('title'))) || meta('og:title'), thumbnail: meta('og:image'), streams });
  });

  if (/^(?:www\.)?eporner\.com$/.test(host)) attempt(() => {
    let hash = '';
    for (const text of scripts()) {
      const found = /hash\s*[:=]\s*["']([\da-f]{32})/.exec(text);
      if (found) { hash = found[1]; break; }
    }
    if (!hash) return;
    add({ provider: 'eporner', hash, title: meta('og:title'), thumbnail: meta('og:image'), duration: meta('duration'), av1: !!document.querySelector('.download-av1') });
  });

  if (/^(?:\w+\.)?youjizz\.com$/.test(host)) attempt(() => {
    for (const text of scripts()) {
      const marker = /[Ee]ncodings\s*=\s*\[/.exec(text);
      const list = marker && objectAt(text, marker.index + marker[0].length - 1);
      if (!Array.isArray(list)) continue;
      const encodings = list.slice(0, 20).filter((entry) => entry && typeof entry === 'object')
        .map((entry) => ({ filename: address(entry.filename), name: string(entry.name, 20), quality: string(entry.quality, 20) })).filter((entry) => entry.filename);
      if (encodings.length) add({ provider: 'youjizz', title: meta('og:title') || string(document.title), encodings });
      break;
    }
  });

  attempt(() => {
    const flashvars = window.flashvars;
    if (!flashvars || typeof flashvars !== 'object') return;
    const player = typeof window.kt_player === 'function' || [...document.scripts].some((script) => /\/kt_player\.js/.test(script.src || ''));
    if (!player && !flashvars.license_code) return;
    const sources = Object.keys(flashvars).filter((name) => /^video_(?:url|alt_url\d*)$/.test(name)).slice(0, 10)
      .map((name) => ({ name, url: string(flashvars[name], 4000), label: string(flashvars[`${name}_text`], 40) }))
      .filter((source) => source.url.includes('/get_file/'));
    const id = string(flashvars.video_id, 40);
    if (!sources.length || !/^\d+$/.test(id)) return;
    add({
      provider: 'kvs', id, title: string(flashvars.video_title) || meta('og:title') || string(document.title), thumbnail: address(flashvars.preview_url),
      license: string(flashvars.license_code, 40), sources,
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
const originOf = (url) => { try { return new URL(url).origin; } catch { return ''; } };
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

/**
 * The JavaScript object or array literal starting at the first { or [ from `start`, read as JSON (strings in either quote,
 * bare keys, trailing commas), or null — what yt-dlp's js_to_json reads of a page's player setup.
 */
function literalAt(value, start = 0) {
  if (typeof value !== 'string' || start < 0) return null;
  const pattern = /[[{]/g;
  pattern.lastIndex = start;
  const found = pattern.exec(value);
  if (!found) return null;
  const escapes = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', 0: '\0' };
  let output = '', depth = 0;
  for (let i = found.index; i < value.length && output.length < TEXT_MAX; i++) {
    const character = value[i];
    if (character === '"' || character === "'") {
      let content = '';
      let j = i + 1;
      for (; j < value.length && value[j] !== character; j++) {
        if (value[j] !== '\\') { content += value[j]; continue; }
        const next = value[++j];
        if (next === 'u' && /^[\da-f]{4}$/i.test(value.slice(j + 1, j + 5))) { content += String.fromCharCode(parseInt(value.slice(j + 1, j + 5), 16)); j += 4; }
        else if (next === 'x' && /^[\da-f]{2}$/i.test(value.slice(j + 1, j + 3))) { content += String.fromCharCode(parseInt(value.slice(j + 1, j + 3), 16)); j += 2; }
        else content += Object.hasOwn(escapes, next) ? escapes[next] : next;
      }
      if (j >= value.length) return null;
      output += JSON.stringify(content);
      i = j;
    } else if (/[A-Za-z_$]/.test(character)) {
      const word = /^[\w$]+/.exec(value.slice(i, i + 200))[0];
      output += ['true', 'false', 'null'].includes(word) ? word : word === 'undefined' ? 'null' : JSON.stringify(word);
      i += word.length - 1;
    } else {
      if (character === '{' || character === '[') depth++;
      else if (character === '}' || character === ']') depth--;
      output += character;
      if (depth === 0) return jsonOf(output.replace(/,(\s*[}\]])/g, '$1'));
    }
  }
  return null;
}
/** The literal right after the first match of `pattern` (which ends just before it), or null. */
const literalAfter = (value, pattern) => {
  const found = typeof value === 'string' ? pattern.exec(value) : null;
  return found ? literalAt(value, found.index + found[0].length) : null;
};

/** A page's <meta property|name|itemprop="name" content="…">, decoded, or ''. */
function metaOf(html, name) {
  const escaped = name.replace(/[.:]/g, '\\$&');
  const found = new RegExp(`<meta\\s[^>]*?(?:property|name|itemprop)=["']${escaped}["'][^>]*?\\scontent=(["'])([^"']*)\\1`, 'i').exec(html)
    || new RegExp(`<meta\\s[^>]*?content=(["'])([^"']*)\\1[^>]*?\\s(?:property|name|itemprop)=["']${escaped}["']`, 'i').exec(html);
  return found ? decodeEntities(found[2]).trim() : '';
}

/** Seconds of "123", "PT1H2M3S" or "12:34". */
function durationOf(value) {
  if (number(value)) return number(value);
  const iso = /^P?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/i.exec(text(value, 40));
  if (iso && (iso[1] || iso[2] || iso[3])) return (Number(iso[1]) || 0) * 3600 + (Number(iso[2]) || 0) * 60 + Math.round(Number(iso[3]) || 0);
  const clock = /^(\d+):(\d{2})(?::(\d{2}))?$/.exec(text(value, 40));
  if (!clock) return 0;
  return clock[3] ? Number(clock[1]) * 3600 + Number(clock[2]) * 60 + Number(clock[3]) : Number(clock[1]) * 60 + Number(clock[2]);
}

/** The picture height a label or a file's address names ("720p", "1280x720", "4K"), as yt-dlp's parse_resolution reads it, or 0. */
function heightOf(value) {
  const label = text(value, 400);
  const size = /(?:^|[^a-z0-9])\d+\s*[x×]\s*(\d+)(?![a-z0-9])/i.exec(label);
  if (size) return Number(size[1]);
  const lines = /(?:^|[^a-z0-9])(\d{3,4})[pi](?![a-z0-9])/i.exec(label);
  if (lines) return Number(lines[1]);
  const wide = /(?:^|[^a-z0-9])([48])k(?![a-z0-9])/i.exec(label);
  return wide ? Number(wide[1]) * 540 : 0;
}

/** Each site's addresses (its pages, its players' frames): a target, or null. */
const ADDRESSES = [
  (url) => {
    if (SITES.thumbzilla.test(url.hostname)) {
      const id = (/^\/video\/([\da-z]+)/.exec(url.pathname) || [])[1];
      return id ? { provider: 'pornhub', id, url: `https://www.pornhub.com/view_video.php?viewkey=${id}` } : null;
    }
    if (!SITES.pornhub.test(url.hostname)) return null;
    const id = (/^\/(?:view_video\.php|video\/show)$/.test(url.pathname) && /^([\da-z]+)$/.exec(url.searchParams.get('viewkey') || '') || /^\/embed\/([\da-z]+)/.exec(url.pathname) || [])[1];
    return id ? { provider: 'pornhub', id, url: `https://${url.hostname}/view_video.php?viewkey=${id}` } : null;
  },
  (url) => {
    const id = SITES.youporn.test(url.hostname) && (/^\/(?:watch|embed)\/(\d+)(?:[/?#]|$)/.exec(url.pathname) || [])[1];
    return id ? { provider: 'youporn', id, url: `https://www.youporn.com/watch/${id}` } : null;
  },
  (url) => {
    const id = url.hostname === 'embed.redtube.com' ? (/^(\d+)$/.exec(url.searchParams.get('id') || '') || [])[1]
      : SITES.redtube.test(url.hostname) && (/^\/(\d+)\/?$/.exec(url.pathname) || [])[1];
    return id ? { provider: 'redtube', id, url: `https://www.redtube.com/${id}` } : null;
  },
  (url) => {
    const id = SITES.tube8.test(url.hostname) && (/^\/(?:[^/]+\/)+(\d{5,})\/?$/.exec(url.pathname) || [])[1];
    return id ? { provider: 'tube8', id, url: `https://www.tube8.com${url.pathname}` } : null;
  },
  (url) => {
    if (!SITES.xvideos.test(url.hostname)) return null;
    const page = /^\/video(?:(\d+)|\.([\da-z]+))(?=\/|$)/.exec(url.pathname);
    const embed = /^(?:www|flashservice)\.xvideos\.com$/.test(url.hostname) && /^\/embedframe\/([\da-z]+)/.exec(url.pathname);
    if (page) return { provider: 'xvideos', id: page[1] || page[2], url: `${url.origin}${url.pathname}` };
    if (!embed) return null;
    const id = embed[1];
    return { provider: 'xvideos', id, url: `https://www.xvideos.com/video${/^\d+$/.test(id) ? '' : '.'}${id}/_` };
  },
  (url) => {
    const id = SITES.xnxx.test(url.hostname) && (/^\/video-?([\da-z]+)\//.exec(url.pathname) || [])[1];
    return id ? { provider: 'xnxx', id, url: `${url.origin}${url.pathname}` } : null;
  },
  (url) => {
    if (!SITES.xhamster.test(url.hostname)) return null;
    const origin = url.origin.replace(/^(https?:\/\/(?:.+?\.)?)m\./, '$1');
    if (url.pathname === '/xembed.php') {
      const id = (/^(\d+)$/.exec(url.searchParams.get('video') || '') || [])[1];
      return id ? { provider: 'xhamster', id, url: `${origin}/xembed.php?video=${id}` } : null;
    }
    const found = /^\/movies\/([\dA-Za-z]+)\/[^/]*\.html/.exec(url.pathname) || /^\/videos\/[^/]*-([\dA-Za-z]+)\/?$/.exec(url.pathname);
    return found ? { provider: 'xhamster', id: found[1], url: `${origin}${url.pathname}` } : null;
  },
  (url) => {
    if (!SITES.spankbang.test(url.hostname)) return null;
    const found = /^\/([\da-z]+)\/(?:video|play|embed)\b/.exec(url.pathname) || /^\/[\da-z]+-([\da-z]+)\/playlist\/[^/?#&]+/.exec(url.pathname);
    return found ? { provider: 'spankbang', id: found[1], url: `${url.origin}${url.pathname.replace(`/${found[1]}/embed`, `/${found[1]}/video`)}` } : null;
  },
  (url) => {
    const id = SITES.eporner.test(url.hostname) && (/^\/(?:(?:hd-porn|embed)\/|video-)(\w+)/.exec(url.pathname) || [])[1];
    return id ? { provider: 'eporner', id, url: `https://www.eporner.com${url.pathname}` } : null;
  },
  (url) => {
    const found = SITES.youjizz.test(url.hostname) && /^\/videos\/(?:[^/#?]*-(\d+)\.html|embed\/(\d+))/.exec(url.pathname);
    return found ? { provider: 'youjizz', id: found[1] || found[2], url: `${url.origin}${url.pathname}` } : null;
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

/** A hint of a frame (from pageHints()) as a target: the frame's own address names the video (a KVS player names its own). */
function hintTarget(hint, frameUrl) {
  const data = { ...hint };
  delete data.provider;
  delete data.frameUrl;
  if (hint.provider === 'kvs') {
    const id = text(hint.id, 40);
    const host = hostOf(frameUrl);
    if (!/^\d+$/.test(id) || !host || !Array.isArray(hint.sources)) return null;
    delete data.id;
    return { provider: 'kvs', id: `${host}:${id}`, url: frameUrl, hint: data };
  }
  const target = addressTarget(frameUrl);
  return target && target.provider === hint.provider ? { ...target, hint: data } : null;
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
      if (target.hint && !kept.hint) kept.hint = target.hint;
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
  for (const hint of Array.isArray(hints) ? hints : []) {
    if (!hint || typeof hint !== 'object') continue;
    const frameUrl = webUrl(hint.frameUrl) || page;
    if (frameUrl) add(hintTarget(hint, frameUrl), frameUrl);
  }
  return targets;
}

// ------------------------------------------------------------------------------------------------------- asking
/** A request's answer, however it was made (fetch() or pageFetch()): { ok, status, url, text }; never throws. */
async function answerOf(send, url, init = {}) {
  try {
    const response = await send(url, init);
    if (!response) return { ok: false, status: 0, url, text: '' };
    const body = typeof response.text === 'function' ? await response.text() : typeof response.text === 'string' ? response.text : '';
    return { ok: !!response.ok, status: Number(response.status) || 0, url: webUrl(response.url) || url, text: body.slice(0, TEXT_MAX) };
  } catch {
    return { ok: false, status: 0, url, text: '' };
  }
}

/**
 * How to ask for `url`: from inside the tab when a frame of it is on that origin (its cookies, its age check, its challenge
 * cookie), then from the background with the user's cookies.
 */
function sendersOf(target, { fetch, pageFetch, pageUrl }, url) {
  const origin = originOf(url);
  const frameUrl = [target.frameUrl, pageUrl].find((candidate) => webUrl(candidate) && originOf(candidate) === origin);
  const senders = [];
  if (frameUrl && typeof pageFetch === 'function') senders.push((address, init) => pageFetch(address, { ...init, frameUrl }));
  senders.push((address, init) => fetch(address, { ...init, credentials: 'include' }));
  return senders;
}

/** The first answer to `url` that `read(text, finalUrl)` makes something of, or null. */
async function firstOf(target, context, url, init, read) {
  for (const send of sendersOf(target, context, url)) {
    const answer = await answerOf(send, url, init);
    const found = answer.ok ? read(answer.text, answer.url) : null;
    if (found) return found;
  }
  return null;
}

// ------------------------------------------------------------------------------------------------------- the rows
const LANGUAGE_NAMES = (() => { try { return new Intl.DisplayNames(['en'], { type: 'language' }); } catch { return null; } })();
function languageName(code) {
  try { return (LANGUAGE_NAMES && LANGUAGE_NAMES.of(code)) || code; } catch { return code; }
}

/**
 * One video's rows. versions: [{ url, format, height, width?, size?, codec?, quality? }], one row per quality (the others of
 * that quality its variants: `prefer`'s format first, then H.264); master: an HLS master, a row when no quality has an HLS
 * file of its own; subtitles: [{ url, format, language }].
 */
function rowsOf(video, { versions = [], master = '', subtitles = [], prefer = 'mp4' }) {
  const common = {
    provider: video.provider, ...(text(video.title) ? { title: decodeEntities(text(video.title)) } : {}), ...(webUrl(video.thumbnail) ? { thumbnail: video.thumbnail } : {}),
    ...(number(video.duration) ? { duration: number(video.duration) } : {}), ...(video.headers ? { headers: { ...video.headers } } : {}), sources: ['site'],
  };
  const row = (suffix, fields) => ({ key: `${video.provider}:${video.id}:${suffix}`, ...common, ...fields });
  const known = new Set();
  const groups = new Map();
  for (const version of versions) {
    if (!webUrl(version.url) || known.has(version.url)) continue;
    known.add(version.url);
    const height = number(version.height);
    const quality = height ? `${height}p` : text(version.quality, 20) || version.format;
    if (!groups.has(quality)) groups.set(quality, []);
    groups.get(quality).push({ ...version, height, quality });
  }
  const rank = (version) => Number(version.format !== prefer) * 10 + (Object.hasOwn(CODEC_RANKS, version.codec) ? CODEC_RANKS[version.codec] : 0);
  const ordered = [...groups.values()].map((group) => group.sort((first, second) => rank(first) - rank(second)))
    .sort((first, second) => second[0].height - first[0].height);
  const rows = [];
  // the master after the rows of a known height, before the others
  let masterLeft = webUrl(master) && ![...groups.values()].flat().some((version) => version.format === 'hls');
  const addMaster = () => {
    if (masterLeft) rows.push(row('hls', { kind: 'video', url: master, format: 'hls' }));
    masterLeft = false;
  };
  for (const group of ordered) {
    const [main] = group;
    if (!main.height) addMaster();
    const variants = group.length > 1 ? group.map(({ url, format, height, width = 0, codec = '', size = 0, quality }) => ({ url, format, height, width: number(width), ...(codec ? { codec } : {}), size: number(size), quality })) : null;
    rows.push(row(main.quality, {
      kind: 'video', url: main.url, format: main.format, height: main.height, width: number(main.width), quality: main.quality, size: number(main.size),
      ...(main.codec ? { codec: main.codec } : {}), ...(variants ? { variants } : {}),
    }));
  }
  addMaster();
  if (!rows.length) return rows;
  for (const subtitle of subtitles) {
    if (!webUrl(subtitle.url)) continue;
    const label = languageName(subtitle.language);
    rows.push(row(`subtitle:${subtitle.language}`, {
      kind: 'subtitle', url: subtitle.url, format: subtitle.format, title: common.title ? `${common.title} (${label})` : label, quality: subtitle.language, duration: 0,
    }));
  }
  return rows;
}

// ---------------------------------------------------------------------------------------------------- Aylo (Pornhub…)
/** A JavaScript var block like Pornhub's `var media_1=…;var quality_720p=…`, its values put together (yt-dlp's extract_js_vars). */
function javascriptVariables(block) {
  const values = {};
  const valueOf = (part) => {
    const clean = part.replace(/\/\*[\s\S]*?\*\//g, '');
    if (clean.includes('+')) return clean.split('+').map(valueOf).join('');
    const trimmed = clean.trim();
    if (Object.hasOwn(values, trimmed)) return values[trimmed];
    return /^(["']).*\1$/s.test(trimmed) ? trimmed.slice(1, -1) : trimmed;
  };
  for (const assignment of block.split(';')) {
    const found = /^\s*(?:var\s+)?([\w$]+)\s*=([\s\S]*)$/.exec(assignment);
    if (found) values[found[1]] = valueOf(found[2]);
  }
  return values;
}

/** An Aylo page's player: { definitions, title, thumbnail, duration, subtitle }, or null. */
function ayloPage(html) {
  const flashvars = literalAfter(html, /var\s+flashvars(?:_\d+)?\s*=\s*(?=\{)/) || {};
  const playervars = literalAfter(html, /\bplayervars\s*:\s*(?=\{)/) || {};
  let definitions = [flashvars.mediaDefinitions, playervars.mediaDefinitions, literalAfter(html, /["']?mediaDefinitions?["']?\s*:\s*(?=\[)/)].find(Array.isArray) || [];
  if (!definitions.length && flashvars.encrypted !== true) {
    for (const [name, value] of Object.entries(flashvars)) {
      const height = (/^quality_(\d+)p$/i.exec(name) || [])[1];
      if (height && typeof value === 'string') definitions.push({ videoUrl: value, quality: height });
    }
  }
  if (!definitions.length) {
    const block = (/(var\s+(?:media|quality|qualityItems)_.+)/.exec(html) || [])[1];
    for (const [name, value] of Object.entries(block ? javascriptVariables(block) : {})) {
      if (name.startsWith('qualityItems')) for (const item of (Array.isArray(jsonOf(value)) ? jsonOf(value) : [])) definitions.push({ videoUrl: item && item.url });
      else if (/^(?:media|quality)_/.test(name)) definitions.push({ videoUrl: value });
    }
  }
  definitions = definitions.filter((definition) => definition && typeof definition === 'object' && typeof definition.videoUrl === 'string');
  if (!definitions.length) return null;
  return {
    definitions,
    title: metaOf(html, 'twitter:title') || metaOf(html, 'og:title') || text(flashvars.video_title) || text(playervars.title),
    thumbnail: webUrl(flashvars.image_url) || metaOf(html, 'og:image') || webUrl((/(?:imageurl\s*=|poster\s*:)\s*(["'])(https?:\/\/.+?)\1/.exec(html) || [])[2]),
    duration: number(flashvars.video_duration) || number(playervars.duration) || durationOf(metaOf(html, 'video:duration')) || number((/videoDuration\s*:\s*(\d+)/.exec(html) || [])[1]),
    subtitle: webUrl(flashvars.closedCaptionsFile),
  };
}

/** Files of mediaDefinitions; the definitions that are lists (get_media, /media/mp4, /media/hls) are asked for theirs. */
async function ayloVersions(definitions, base, target, context) {
  const versions = [];
  let master = '';
  const lists = [];
  const take = (definition, nested) => {
    if (!definition || typeof definition !== 'object') return;
    const url = absoluteUrl(text(definition.videoUrl, 8192), base);
    if (!url) return;
    const path = pathOf(url);
    if (!/\.(?:m3u8|mp4)$/i.test(path)) {
      if (!nested && !lists.includes(url) && lists.length < LISTS_MAX) lists.push(url);
      return;
    }
    const hls = /\.m3u8$/i.test(path) || definition.format === 'hls';
    const quality = typeof definition.quality === 'string' || typeof definition.quality === 'number' ? number(definition.quality) : 0;
    const height = quality || (Array.isArray(definition.quality) ? 0 : number(definition.height) || number((/(\d{3,4})[pP]?_\d+[kK]/.exec(url) || [])[1]));
    if (hls && !height) master = master || url;
    else versions.push({ url, format: hls ? 'hls' : 'mp4', height, width: number(definition.width), size: number(definition.videoSize), codec: 'h264' });
  };
  for (const definition of definitions.slice(0, DEFINITIONS_MAX)) take(definition, false);
  for (const list of lists) {
    const entries = await firstOf(target, context, list, {}, (body) => (Array.isArray(jsonOf(body)) ? jsonOf(body) : null));
    for (const entry of (entries || []).slice(0, DEFINITIONS_MAX)) take(entry, true);
  }
  return { versions, master };
}

async function aylo(target, context) {
  const page = webUrl(target.url);
  let data = target.hint && Array.isArray(target.hint.definitions) ? target.hint : null;
  let found = data ? await ayloVersions(data.definitions, page, target, context) : { versions: [], master: '' };
  if (!found.versions.length && !found.master && page) {
    const read = await firstOf(target, context, page, {}, (html) => ayloPage(html));
    if (!read) return { items: [] };
    data = { ...read, ...Object.fromEntries(Object.entries(data || {}).filter(([, value]) => value && !Array.isArray(value))) };
    found = await ayloVersions(read.definitions, page, target, context);
  }
  if (!data) return { items: [] };
  const origin = originOf(page);
  const video = {
    provider: target.provider, id: target.id, title: text(data.title), thumbnail: webUrl(data.thumbnail), duration: durationOf(data.duration),
    ...(target.provider === 'pornhub' && origin ? { headers: { Referer: `${origin}/`, Origin: origin } } : {}),
  };
  const subtitles = webUrl(data.subtitle) ? [{ url: data.subtitle, format: 'srt', language: 'en' }] : [];
  return { items: rowsOf(video, { versions: found.versions, master: found.master, subtitles }) };
}

// ---------------------------------------------------------------------------------------------------- XVideos, XNXX
/** html5player's setVideoUrlLow / setVideoUrlHigh / setVideoHLS / setVideoTitle / setThumbUrl169 calls of a page, or null. */
function html5Player(html, url) {
  const call = (name) => {
    const found = new RegExp(`set${name}\\s*\\(\\s*(["'])((?:(?!\\1).)+)\\1`).exec(html);
    return found ? found[2].replace(/\\(.)/g, '$1') : '';
  };
  const low = absoluteUrl(call('VideoUrlLow'), url), high = absoluteUrl(call('VideoUrlHigh'), url), hls = absoluteUrl(call('VideoHLS'), url);
  if (!low && !high && !hls) return null;
  return {
    low, high, hls, title: metaOf(html, 'og:title') || decodeEntities((/<title>(.+?)\s+-\s+XVID/.exec(html) || [])[1] || '') || call('VideoTitle'),
    thumbnail: metaOf(html, 'og:image') || absoluteUrl(call('ThumbUrl169'), url) || absoluteUrl(call('ThumbUrl'), url), duration: number(metaOf(html, 'og:duration')),
  };
}

async function xvideos(target, context) {
  const hint = target.hint && (webUrl(target.hint.low) || webUrl(target.hint.high) || webUrl(target.hint.hls)) ? target.hint : null;
  const data = hint || (webUrl(target.url) ? await firstOf(target, context, target.url, {}, html5Player) : null);
  if (!data) return { items: [] };
  const versions = [
    { url: webUrl(data.high), format: 'mp4', quality: 'high', height: heightOf(pathOf(data.high)) },
    { url: webUrl(data.low), format: 'mp4', quality: 'low', height: heightOf(pathOf(data.low)) },
  ];
  const video = { provider: target.provider, id: target.id, title: text(data.title), thumbnail: webUrl(data.thumbnail), duration: number(data.duration) };
  return { items: rowsOf(video, { versions, master: webUrl(data.hls) }) };
}

// ---------------------------------------------------------------------------------------------------------- xHamster
/** xHamster's ciphers of its file addresses: one step of each numbered byte generator (state: { seed }), as yt-dlp ports them. */
const XHAMSTER_GENERATORS = Object.freeze({
  1: (state) => { state.seed = (Math.imul(state.seed, 1664525) + 1013904223) | 0; return state.seed; },
  2: (state) => {
    let seed = state.seed;
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    state.seed = seed;
    return seed;
  },
  3: (state) => {
    let seed = state.seed = (state.seed + 0x9e3779b9) | 0;
    seed ^= seed >>> 16;
    seed = Math.imul(seed, 0x85ebca77);
    seed ^= seed >>> 13;
    seed = Math.imul(seed, 0xc2b2ae3d);
    return seed ^ (seed >>> 16);
  },
  4: (state) => {
    let seed = state.seed = (state.seed + 0x6d2b79f5) | 0;
    seed = (seed << 7) | (seed >>> 25);
    seed = (seed + 0x9e3779b9) | 0;
    seed ^= seed >>> 11;
    return Math.imul(seed, 0x27d4eb2d);
  },
  5: (state) => {
    let seed = state.seed;
    seed ^= seed << 7;
    seed ^= seed >>> 9;
    seed ^= seed << 8;
    state.seed = (seed + 0xa5a5a5a5) | 0;
    return state.seed;
  },
  6: (state) => {
    const seed = state.seed = (Math.imul(state.seed, 0x2c9277b5) + 0xac564b05) | 0;
    const mixed = seed ^ (seed >>> 18);
    return (mixed >>> ((seed >>> 27) & 31)) | 0;
  },
  7: (state) => {
    const seed = state.seed = (state.seed + 0x9e3779b9) | 0;
    let mixed = seed ^ (seed << 5);
    mixed = Math.imul(mixed, 0x7feb352d);
    mixed ^= mixed >>> 15;
    return Math.imul(mixed, 0x846ca68b);
  },
});

/** A hexadecimal ciphertext of xHamster's: byte 0 the generator, bytes 1-4 its seed (little-endian), the rest the text XORed; or ''. */
export function xhamsterDecipher(hexadecimal) {
  if (typeof hexadecimal !== 'string' || !/^(?:[\da-f]{2}){6,}$/i.test(hexadecimal)) return '';
  const bytes = hexadecimal.match(/../g).map((pair) => parseInt(pair, 16));
  const step = XHAMSTER_GENERATORS[bytes[0]];
  if (!step) return '';
  const state = { seed: bytes[1] | (bytes[2] << 8) | (bytes[3] << 16) | (bytes[4] << 24) };
  return bytes.slice(5).map((byte) => String.fromCharCode(byte ^ (step(state) & 0xff))).join('');
}

/** A source's address as xHamster's player reads it: ciphered whole, or a ciphered first path segment; '' when it isn't. */
function xhamsterUrl(value) {
  if (/^[\da-f]{12,}$/i.test(value || '')) return webUrl(xhamsterDecipher(value));
  const found = /^(https?:\/\/[^/?#]+)\/([\da-f]{12,})([/,][^?#]*)(.*)$/i.exec(webUrl(value));
  const deciphered = found && xhamsterDecipher(found[2]);
  return deciphered ? webUrl(`${found[1]}/${deciphered}${found[3]}${found[4]}`) : '';
}

/** window.initials of an xHamster page: { title, thumbnail, duration, sources, legacy }, or null. */
function xhamsterPage(html) {
  const initials = literalAfter(html, /window\.initials\s*=\s*(?=\{)/);
  const video = initials && initials.videoModel;
  if (!video || typeof video !== 'object') return null;
  return {
    title: text(video.title), thumbnail: webUrl(video.thumbURL), duration: number(video.duration),
    sources: (initials.xplayerSettings && initials.xplayerSettings.sources) || {}, legacy: video.sources && typeof video.sources === 'object' ? video.sources : {},
  };
}

async function xhamster(target, context) {
  let data = target.hint && target.hint.sources && typeof target.hint.sources === 'object' ? target.hint : null;
  let page = webUrl(target.url);
  if (!data && page) {
    // an xembed.php page only links to the video's own page
    data = await firstOf(target, context, page, {}, (html) => {
      const link = absoluteUrl(decodeEntities((new RegExp(`href="(https?://(?:[^/"]+\\.)?xhamster\\.com/(?:movies/${target.id}/[^"]*\\.html|videos/[^"/]*-${target.id})[^"]*)"`).exec(html) || [])[1] || ''), page);
      return xhamsterPage(html) || (link ? { link } : null);
    });
    if (data && data.link) {
      page = data.link;
      data = await firstOf(target, context, page, {}, xhamsterPage);
    }
  }
  if (!data || !data.sources) return { items: [] };
  const versions = [];
  for (const [quality, url] of Object.entries(data.legacy || {}).flatMap(([name, list]) => (name === 'download' || !list || typeof list !== 'object' ? [] : Object.entries(list)))) {
    if (webUrl(url)) versions.push({ url, format: /\.m3u8(?:$|\?)/.test(url) ? 'hls' : 'mp4', height: heightOf(quality), codec: /\.av1\./.test(url) ? 'av1' : 'h264' });
  }
  const standard = data.sources.standard && typeof data.sources.standard === 'object' ? data.sources.standard : {};
  for (const [codec, list] of Object.entries(standard)) {
    for (const entry of Array.isArray(list) ? list : []) {
      if (!entry || typeof entry !== 'object') continue;
      const url = xhamsterUrl(entry.url) || xhamsterUrl(entry.fallback);
      const label = text(entry.quality, 20) || text(entry.label, 20);
      if (url) versions.push({ url, format: /\.m3u8$/.test(pathOf(url)) ? 'hls' : 'mp4', height: number((/^(\d+)p/i.exec(label) || [])[1]), codec: /av1/i.test(codec) ? 'av1' : 'h264' });
    }
  }
  const hls = data.sources.hls && typeof data.sources.hls === 'object' ? data.sources.hls : {};
  const referer = page || context.pageUrl;
  const video = { provider: 'xhamster', id: target.id, title: text(data.title), thumbnail: webUrl(data.thumbnail), duration: number(data.duration), ...(referer ? { headers: { Referer: referer } } : {}) };
  // (yt-dlp: the HTTP files answer "Wrong key" at times, even deciphered by the site's own player: HLS first)
  return { items: rowsOf(video, { versions, master: xhamsterUrl(hls.url) || xhamsterUrl(hls.fallback), prefer: 'hls' }) };
}

// ---------------------------------------------------------------------------------------------------------- SpankBang
/** A SpankBang page's streams: { title, thumbnail, streams: { name: url } } from stream_data or the stream_url_… variables, plus its stream key. */
function spankbangPage(html) {
  const streams = {};
  const data = literalAfter(html, /\bstream_data\s*=\s*(?=\{)/) || {};
  for (const [name, value] of Object.entries(data)) {
    const url = absoluteUrl(Array.isArray(value) ? value[0] : value, 'https://spankbang.com/');
    if (url) streams[name] = url;
  }
  for (const [, name, , value] of html.matchAll(/stream_url_([^\s=]+)\s*=\s*(["'])((?:(?!\2).)+)\2/g)) {
    const url = absoluteUrl(value, 'https://spankbang.com/');
    if (url && !streams[name]) streams[name] = url;
  }
  const key = (/data-streamkey\s*=\s*(["'])((?:(?!\1).)+)\1/.exec(html) || [])[2] || '';
  if (!Object.keys(streams).length && !key) return null;
  return { title: decodeEntities((/<h1[^>]+\btitle=["']([^"']+)["']/.exec(html) || [])[1] || '') || metaOf(html, 'og:title'), thumbnail: metaOf(html, 'og:image'), streams, key };
}

async function spankbang(target, context) {
  let data = target.hint && target.hint.streams && typeof target.hint.streams === 'object' ? target.hint : null;
  if (!data && webUrl(target.url)) data = await firstOf(target, context, target.url, {}, spankbangPage);
  if (data && !Object.keys(data.streams).length && data.key) {
    const api = 'https://spankbang.com/api/videos/stream';
    const body = new URLSearchParams({ id: data.key, data: '0' }).toString();
    const answer = await firstOf(target, context, api, { method: 'POST', body, headers: { 'Content-Type': FORM, 'X-Requested-With': 'XMLHttpRequest', Referer: target.url } }, (reply) => {
      const streams = jsonOf(reply);
      return streams && typeof streams === 'object' ? streams : null;
    });
    for (const [name, value] of Object.entries(answer || {})) {
      const url = webUrl(Array.isArray(value) ? value[0] : value);
      if (url) data.streams[name] = url;
    }
  }
  if (!data) return { items: [] };
  const versions = [];
  let master = '';
  for (const [name, url] of Object.entries(data.streams)) {
    if (!webUrl(url)) continue;
    const height = heightOf(name.replace(/_/g, ' '));
    if (name.startsWith('m3u8') || /\.m3u8$/.test(pathOf(url))) {
      if (height) versions.push({ url, format: 'hls', height, codec: 'h264' });
      else master = master || url;
    } else if (height && !name.startsWith('mpd') && !/\.mpd$/.test(pathOf(url))) versions.push({ url, format: 'mp4', height, codec: 'h264' });
  }
  const video = { provider: 'spankbang', id: target.id, title: text(data.title), thumbnail: webUrl(data.thumbnail) };
  return { items: rowsOf(video, { versions, master }) };
}

// ---------------------------------------------------------------------------------------------------------- Eporner
/** The hash /xhr/video wants: each 8 hex digits of the page's hash in base 36 (reverse-engineered by yt-dlp from vjs.js). */
export function epornerHash(hash) {
  if (!/^[\da-f]{32}$/i.test(hash || '')) return '';
  return [0, 8, 16, 24].map((start) => parseInt(hash.slice(start, start + 8), 16).toString(36)).join('');
}

function epornerPage(html, url) {
  const hash = (/hash\s*[:=]\s*["']([\da-f]{32})/.exec(html) || [])[1];
  if (!hash) return null;
  return {
    hash, title: metaOf(html, 'og:title') || decodeEntities((/<title>(.+?) - EPORNER/.exec(html) || [])[1] || ''), thumbnail: metaOf(html, 'og:image'),
    duration: metaOf(html, 'duration'), av1: /class=["'][^"']*\bdownload-av1\b/.test(html), final: url,
  };
}

async function eporner(target, context) {
  let data = target.hint && /^[\da-f]{32}$/.test(target.hint.hash || '') ? target.hint : null;
  if (!data && webUrl(target.url)) data = await firstOf(target, context, target.url, {}, epornerPage);
  if (!data) return { items: [] };
  const moved = data.final && addressTarget(data.final);
  const id = moved && moved.provider === 'eporner' ? moved.id : target.id;
  const query = new URLSearchParams({ hash: epornerHash(data.hash), device: 'generic', domain: 'www.eporner.com', fallback: 'false' });
  const answer = await firstOf(target, context, `https://www.eporner.com/xhr/video/${id}?${query}`, {}, (body) => {
    const reply = jsonOf(body);
    return reply && typeof reply === 'object' ? reply : null;
  });
  if (!answer || answer.available === false || !answer.sources || typeof answer.sources !== 'object') return { items: [] };
  const versions = [];
  let master = '';
  for (const [kind, formats] of Object.entries(answer.sources)) {
    if (!formats || typeof formats !== 'object') continue;
    for (const [name, format] of Object.entries(formats)) {
      const url = format && typeof format === 'object' ? webUrl(format.src) : '';
      if (!url) continue;
      if (kind === 'hls') { master = master || url; continue; }
      const height = number((/(\d+)[pP]/.exec(name) || [])[1]);
      versions.push({ url, format: 'mp4', height, quality: text(name, 20), codec: 'h264' });
      if (data.av1) versions.push({ url: url.replace('.mp4', '-av1.mp4'), format: 'mp4', height, quality: text(name, 20), codec: 'av1' });
    }
  }
  const video = { provider: 'eporner', id: target.id, title: text(data.title), thumbnail: webUrl(data.thumbnail), duration: durationOf(data.duration) };
  return { items: rowsOf(video, { versions, master }) };
}

// ---------------------------------------------------------------------------------------------------------- YouJizz
function youjizzPage(html) {
  const encodings = literalAfter(html, /[Ee]ncodings\s*=\s*(?=\[)/);
  if (!Array.isArray(encodings) || !encodings.length) return null;
  return { encodings, title: metaOf(html, 'og:title') || decodeEntities((/<title>([^<]+)<\/title>/.exec(html) || [])[1] || ''), duration: durationOf(text((/<strong>Runtime:<\/strong>([^<]+)/.exec(html) || [])[1], 20)) };
}

async function youjizz(target, context) {
  const data = (target.hint && Array.isArray(target.hint.encodings) ? target.hint : null) || (webUrl(target.url) ? await firstOf(target, context, target.url, {}, youjizzPage) : null);
  if (!data) return { items: [] };
  const versions = [];
  for (const encoding of data.encodings) {
    const url = encoding && typeof encoding === 'object' ? absoluteUrl(encoding.filename, 'https://www.youjizz.com/') : '';
    if (!url) continue;
    const label = text(encoding.name, 20) || text(encoding.quality, 20);
    versions.push({ url, format: /\.m3u8$/.test(pathOf(url)) ? 'hls' : 'mp4', height: number((/^(\d+)(?:[pP]|$)/.exec(label) || [])[1]), quality: label, codec: 'h264' });
  }
  const video = { provider: 'youjizz', id: target.id, title: text(data.title), duration: number(data.duration) };
  return { items: rowsOf(video, { versions }) };
}

// ---------------------------------------------------------------------------------------------------------- KVS
/** The digits that unscramble a KVS player's addresses, from its license_code (yt-dlp's _kvs_get_license_token). */
export function kvsLicenseToken(license) {
  const code = String(license || '').replace(/\$/g, '');
  if (!/^\d{2,}$/.test(code)) return [];
  const digits = [...code].map(Number);
  const changed = code.replace(/0/g, '1');
  const center = Math.floor(changed.length / 2);
  const front = BigInt(changed.slice(0, center + 1)), back = BigInt(changed.slice(center));
  const difference = front > back ? front - back : back - front;
  const token = [];
  [...String(4n * difference).slice(0, center + 1)].forEach((current, index) => {
    for (let offset = 0; offset < 4; offset++) token.push((digits[index + offset] + Number(current)) % 10);
  });
  return token.some(Number.isNaN) ? [] : token;
}

/** A KVS address as the player plays it: `function/0/…` ones have their hash's 32 characters put back in order; '' when it can't be. */
export function kvsRealUrl(value, license) {
  if (typeof value !== 'string') return '';
  if (!value.startsWith('function/0/')) return value;
  const token = kvsLicenseToken(license);
  const found = /^([a-z][\w+.-]*:\/\/[^/?#]*)?([^?#]*)(.*)$/i.exec(value.slice('function/0/'.length));
  const parts = found[2].split('/');
  if (token.length < KVS_HASH_LENGTH || !parts[3] || parts[3].length < KVS_HASH_LENGTH) return '';
  const hash = parts[3].slice(0, KVS_HASH_LENGTH);
  const indices = [...Array(KVS_HASH_LENGTH).keys()];
  let accumulated = 0;
  for (let source = KVS_HASH_LENGTH - 1; source >= 0; source--) {
    accumulated += token[source];
    const destination = (source + accumulated) % KVS_HASH_LENGTH;
    [indices[source], indices[destination]] = [indices[destination], indices[source]];
  }
  parts[3] = indices.map((index) => hash[index]).join('') + parts[3].slice(KVS_HASH_LENGTH);
  return `${found[1] || ''}${parts.join('/')}${found[3]}`;
}

function kvs(target) {
  const hint = target.hint || {};
  const page = webUrl(target.url);
  const versions = [];
  for (const source of Array.isArray(hint.sources) ? hint.sources : []) {
    const raw = source && typeof source === 'object' ? text(source.url, 8192) : '';
    if (!raw.includes('/get_file/')) continue;
    const url = absoluteUrl(kvsRealUrl(raw, hint.license), page);
    const label = text(source.label, 40);
    if (url) versions.push({ url, format: 'mp4', height: heightOf(label) || heightOf(pathOf(url)), quality: label || text(source.name, 20) });
  }
  const video = { provider: 'kvs', id: target.id, title: text(hint.title), thumbnail: absoluteUrl(hint.thumbnail, page), ...(page ? { headers: { Referer: page } } : {}) };
  return { items: rowsOf(video, { versions }) };
}

const RESOLVERS = Object.freeze({
  pornhub: aylo, youporn: aylo, redtube: aylo, tube8: aylo, xvideos, xnxx: xvideos, xhamster, spankbang, eporner, youjizz, kvs,
});

/** One target's rows: { items }. Never throws. */
export async function resolveTarget(target, { fetch, pageFetch, pageUrl } = {}) {
  try {
    if (!target || typeof target !== 'object' || typeof fetch !== 'function') return { items: [] };
    const resolve = Object.hasOwn(RESOLVERS, target.provider) ? RESOLVERS[target.provider] : null;
    if (!resolve || typeof target.id !== 'string' || !target.id) return { items: [] };
    return (await resolve(target, { fetch, pageFetch, pageUrl: webUrl(pageUrl) })) || { items: [] };
  } catch {
    return { items: [] };
  }
}
