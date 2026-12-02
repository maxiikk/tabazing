// The functions the background runs in pages for the media downloader (chrome.scripting.executeScript, in the page's own
// world: the only place where a player's settings and the page's own requests can be seen). Each is self-contained: it is
// sent to the page as text, so it uses nothing from outside itself (what it needs comes as arguments).
//
// Security: the page sees all of this and can fake what it finds. That only changes what the Downloads list shows for
// that page: the background checks every answer (utils/media-downloads.js), and downloads only http(s) and small data: URLs.

/**
 * What one frame shows: { url, title, image, items: [{ url, mime?, kind?, duration?, width?, height?, thumbnail?, quality?, ... }] }.
 * Media elements (their sources, tracks and posters; one fed by MediaSource is `recordable`), images (srcset, lazy-loading
 * attributes, CSS backgrounds, open shadow roots), links to media files, Open Graph and Twitter cards, JSON-LD, the players'
 * own settings (YouTube, JW Player, Video.js, page state objects), media URLs written in the page's scripts, and the
 * media the page has fetched (Resource Timing). `urlPattern`: the source of media-files.js's MEDIA_URL_PATTERN.
 */
export function scanPageMedia(urlPattern) {
  const LIMIT = 500, DATA_LIMIT = 65536, TEXT_LIMIT = 3_000_000, ELEMENT_LIMIT = 30000, STYLE_LIMIT = 2000;
  const found = new Map();
  const pattern = new RegExp(urlPattern, 'gi');
  const absolute = (value) => { try { return new URL(String(value).trim(), document.baseURI).href; } catch { return ''; } };
  // (an empty src="" reads as the page's own address: a web page is never its own media, a video opened in a tab is)
  const ownPage = /html|xml/.test(document.contentType || 'text/html') ? location.href.split('#')[0] : '';
  const add = (value, extra = {}) => {
    const url = absolute(value);
    if (!/^(https?:|data:|blob:)/.test(url) || (url.startsWith('data:') && url.length > DATA_LIMIT) || url.split('#')[0] === ownPage) return;
    if (!found.has(url) && found.size >= LIMIT) return;
    const known = found.get(url) || { url };
    for (const [name, field] of Object.entries(extra)) if (field !== undefined && field !== null && field !== '' && field !== 0 && !known[name]) known[name] = field;
    found.set(url, known);
  };
  const finite = (number) => (Number.isFinite(number) && number > 0 ? number : 0);
  const unescapeText = (text) => text.replace(/\\u002[fF]/g, '/').replace(/\\u0026/g, '&').replace(/\\u003[dD]/g, '=').replace(/\\\//g, '/').replace(/&amp;/g, '&');
  const urlsIn = (text, extra) => {
    if (typeof text !== 'string' || text.length < 12) return;
    for (const match of unescapeText(text.slice(0, TEXT_LIMIT)).matchAll(pattern)) add(match[0].replace(/[.,;:]+$/, ''), extra);
  };
  const frameOf = (video) => {
    try {
      if (!video.videoWidth || video.readyState < 2) return '';
      const canvas = document.createElement('canvas');
      const scale = Math.min(1, 160 / video.videoWidth);
      canvas.width = Math.round(video.videoWidth * scale);
      canvas.height = Math.round(video.videoHeight * scale);
      canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/jpeg', 0.7); // (a frame from another site without CORS can't be read: no picture)
    } catch { return ''; }
  };
  const largestOf = (srcset) => {
    let best = '', bestSize = -1;
    for (const candidate of String(srcset || '').split(/,\s+(?=\S)/)) {
      const [url, descriptor = '1x'] = candidate.trim().split(/\s+/);
      const size = parseFloat(descriptor) * (descriptor.endsWith('w') ? 1 : 1000);
      if (url && size > bestSize) { best = url; bestSize = size; }
    }
    return best;
  };

  // Every element, those in open shadow roots too.
  const elements = [];
  const walk = (root) => {
    for (const element of root.querySelectorAll('*')) {
      if (elements.length >= ELEMENT_LIMIT) return;
      elements.push(element);
      if (element.shadowRoot) walk(element.shadowRoot);
    }
  };
  walk(document);

  const MEDIA_LINK = /\.(mp4|m4v|webm|mkv|mov|avi|flv|wmv|ogv|3gp|mpg|mpeg|m3u8|mpd|mp3|m4a|aac|ogg|oga|opus|wav|flac|weba|wma|vtt|srt|ass|jpe?g|png|gif|webp|avif|svg|bmp|tiff?|heic)(?:[?#]|$)/i;
  let styled = 0;
  for (const element of elements) {
    const tag = element.localName;
    if (tag === 'video' || tag === 'audio') {
      const kind = tag;
      const details = {
        kind, duration: finite(element.duration), width: kind === 'video' ? element.videoWidth : 0, height: kind === 'video' ? element.videoHeight : 0,
        thumbnail: kind === 'video' ? absolute(element.poster || '') || frameOf(element) : '',
      };
      const source = element.currentSrc || element.src;
      if (source && source.startsWith('blob:')) add(source, { ...details, recordable: true });
      else if (source) add(source, details);
      for (const child of element.querySelectorAll('source')) if (child.src) add(child.src, { ...details, mime: child.type });
      for (const track of element.querySelectorAll('track')) if (track.src) add(track.src, { kind: 'subtitle', name: track.label || track.srclang });
      if (element.poster) add(element.poster, { kind: 'image' });
    } else if (tag === 'img') {
      const best = largestOf(element.srcset);
      for (const value of [element.currentSrc, element.src, best, element.dataset.src, element.dataset.original, element.dataset.lazySrc, element.dataset.srcset && largestOf(element.dataset.srcset)]) {
        if (value) add(value, { kind: 'image', width: element.naturalWidth, height: element.naturalHeight, name: element.alt });
      }
    } else if (tag === 'source' && element.parentElement && element.parentElement.localName === 'picture') {
      const best = largestOf(element.srcset || element.dataset.srcset);
      if (best) add(best, { kind: 'image', mime: element.type });
    } else if (tag === 'a' || tag === 'area') {
      if (MEDIA_LINK.test(element.href || '')) add(element.href, { name: (element.download || element.textContent || '').trim().slice(0, 100) });
    } else if (tag === 'embed' || tag === 'object') {
      const value = element.src || element.data;
      if (value && MEDIA_LINK.test(value)) add(value, { mime: element.type });
    } else if (tag === 'meta') {
      const name = (element.getAttribute('property') || element.getAttribute('name') || '').toLowerCase();
      if (/^(og:video(:url|:secure_url)?|og:audio(:url|:secure_url)?|twitter:player:stream|og:image(:url|:secure_url)?|twitter:image(:src)?)$/.test(name) && element.content) {
        add(element.content, { kind: name.includes('image') ? 'image' : undefined });
      }
    } else if (tag === 'link' && /\b(image_src|preload)\b/.test(element.rel) && element.href && (element.rel !== 'preload' || /^(image|video|audio|fetch)$/.test(element.as))) {
      add(element.href, { kind: element.as === 'image' || element.rel === 'image_src' ? 'image' : undefined });
    } else if (tag === 'script' && !element.src) {
      if (element.type === 'application/ld+json') {
        try {
          const visit = (value) => {
            if (!value || typeof value !== 'object') return;
            if (Array.isArray(value)) { value.forEach(visit); return; }
            const duration = /^P/.test(value.duration || '') ? value.duration : '';
            const seconds = duration ? ((/(\d+)H/.exec(duration) || [0, 0])[1] * 3600 + (/(\d+)M/.exec(duration) || [0, 0])[1] * 60 + Number((/([\d.]+)S/.exec(duration) || [0, 0])[1])) : 0;
            if (typeof value.contentUrl === 'string') add(value.contentUrl, { duration: seconds, name: value.name, thumbnail: typeof value.thumbnailUrl === 'string' ? value.thumbnailUrl : Array.isArray(value.thumbnailUrl) ? value.thumbnailUrl[0] : '' });
            Object.values(value).forEach(visit);
          };
          visit(JSON.parse(element.textContent));
        } catch {}
      } else urlsIn(element.textContent);
    }
    // CSS background pictures: the element's own style always; the computed one for the first elements (it is slow).
    const inline = element.style && element.style.backgroundImage;
    let background = inline && inline !== 'none' ? inline : '';
    if (!background && styled < STYLE_LIMIT && element.nodeType === 1 && tag !== 'script' && tag !== 'style') {
      styled++;
      try { const computed = getComputedStyle(element).backgroundImage; if (computed && computed !== 'none') background = computed; } catch {}
    }
    if (background) for (const match of background.matchAll(/url\(\s*(['"]?)(.*?)\1\s*\)/g)) add(match[2], { kind: 'image' });
  }

  // The players' own settings.
  try {
    const player = document.getElementById('movie_player');
    let response = player && typeof player.getPlayerResponse === 'function' ? player.getPlayerResponse() : null;
    if (!response && window.ytInitialPlayerResponse) response = window.ytInitialPlayerResponse;
    const wanted = new URLSearchParams(location.search).get('v') || (/\/(?:shorts|embed|live)\/([\w-]{11})/.exec(location.pathname) || [])[1];
    if (response && response.videoDetails && (!wanted || response.videoDetails.videoId === wanted)) {
      const details = response.videoDetails;
      const thumbnails = (details.thumbnail && details.thumbnail.thumbnails) || [];
      const thumbnail = thumbnails.length ? thumbnails[thumbnails.length - 1].url : `https://i.ytimg.com/vi/${details.videoId}/hqdefault.jpg`;
      const streaming = response.streamingData || {};
      const formats = [...(streaming.formats || []).map((format) => ({ format, adaptive: false })), ...(streaming.adaptiveFormats || []).map((format) => ({ format, adaptive: true }))];
      for (const { format, adaptive } of formats) {
        if (!format.url) continue; // (a signatureCipher: it needs YouTube's player code to be read)
        const mime = String(format.mimeType || '').split(';')[0];
        const audioOnly = mime.startsWith('audio/');
        add(format.url, {
          mime, size: Number(format.contentLength) || 0, duration: (Number(format.approxDurationMs) || 0) / 1000, width: format.width, height: format.height,
          quality: format.qualityLabel, bitrate: audioOnly ? Math.round((format.averageBitrate || format.bitrate || 0) / 1000) : 0,
          audioOnly, videoOnly: adaptive && !audioOnly, thumbnail, title: details.title, kind: audioOnly ? 'audio' : 'video',
        });
      }
      const length = Number(details.lengthSeconds) || 0;
      if (streaming.hlsManifestUrl) add(streaming.hlsManifestUrl, { kind: 'video', thumbnail, title: details.title, live: !!details.isLive, duration: length });
      if (streaming.dashManifestUrl) add(streaming.dashManifestUrl, { kind: 'video', thumbnail, title: details.title, duration: length });
    }
  } catch {}
  try {
    if (typeof window.jwplayer === 'function') {
      const playlist = window.jwplayer().getPlaylist ? window.jwplayer().getPlaylist() : [];
      for (const entry of playlist || []) {
        for (const source of entry.sources || []) if (source.file) add(source.file, { thumbnail: entry.image, title: entry.title, quality: source.label, duration: Number(entry.duration) || 0 });
        for (const track of entry.tracks || []) if (track.file && /captions|subtitles/.test(track.kind || '')) add(track.file, { kind: 'subtitle', name: track.label });
      }
    }
  } catch {}
  try {
    if (window.videojs && typeof window.videojs.getPlayers === 'function') {
      for (const player of Object.values(window.videojs.getPlayers())) {
        if (!player || typeof player.currentSources !== 'function') continue;
        const poster = typeof player.poster === 'function' ? player.poster() : '';
        for (const source of player.currentSources()) if (source.src && !source.src.startsWith('blob:')) add(source.src, { mime: source.type, thumbnail: poster, duration: finite(player.duration()) });
      }
    }
  } catch {}
  // Page state objects players read their sources from (Vimeo's playerConfig, Next.js, Nuxt, Redux stores, flashvars...).
  try {
    const names = ['playerConfig', '__INITIAL_STATE__', '__PRELOADED_STATE__', '__NUXT__', '__APOLLO_STATE__', '__playinfo__', 'videoData', 'playerData'];
    for (const name of Object.keys(window)) if (/^flashvars/i.test(name)) names.push(name);
    for (const name of names) {
      const value = window[name];
      if (value && typeof value === 'object') { try { urlsIn(JSON.stringify(value).slice(0, TEXT_LIMIT)); } catch {} }
    }
  } catch {}
  // What the page has fetched (cross-origin entries too: their URL is always given).
  try {
    for (const entry of performance.getEntriesByType('resource')) {
      if (entry.initiatorType === 'img' || entry.initiatorType === 'css') { if (/\.(jpe?g|png|gif|webp|avif)(?:[?#]|$)/i.test(entry.name)) add(entry.name, { kind: 'image' }); }
      else if (MEDIA_LINK.test(entry.name) && !/\.(ts|m4s)(?:[?#]|$)/i.test(entry.name)) add(entry.name, {});
    }
  } catch {}

  const meta = (name) => { const element = document.querySelector(`meta[property="${name}"], meta[name="${name}"]`); return element ? element.content : ''; };
  return { url: location.href, title: document.title || '', image: absolute(meta('og:image') || meta('twitter:image') || ''), items: [...found.values()] };
}

/**
 * Deep search and recording, put in a page as it starts loading (so it sees everything the page does):
 *   - every request's answer (fetch, XMLHttpRequest), every JSON.parse and atob, is searched for media URLs, and an answer that
 *     is an HLS playlist or a DASH manifest is reported by its own URL (one without a file extension);
 *   - when `record` is set, what the page's players give MediaSource (SourceBuffer.appendBuffer) is kept, track by track, and
 *     saved as files when the video ends or when the switcher asks (cat-catch's "cache capture"): the way to save a video the
 *     page builds out of hidden parts.
 * Reports go to media-relay.js by the 'tabazing:found' event, as JSON: { urls } or { recording: { tracks, bytes, seconds } }.
 * window[Symbol.for('tabazing.search')].action('save' | 'stop' | 'speed', value) is what mediaRecorderAction calls.
 */
export function mediaSearchHook({ urlPattern, record = false }) {
  const KEY = Symbol.for('tabazing.search');
  if (window[KEY]) { if (record) window[KEY].action('record'); return; }
  const EVENT = 'tabazing:found';
  const pattern = new RegExp(urlPattern, 'gi');
  const MEDIA_HINT = /m3u8|mpd|mp4|webm|m4a|mp3|mov|flv|m4v|mkv|ogg|opus|flac|wav|aac|vtt|srt/i;
  const seen = new Set(), pending = new Map(); // url -> 'hls' / 'dash' for an answer that is a playlist, else ''
  let timer = 0;
  const emit = (report) => document.dispatchEvent(new CustomEvent(EVENT, { detail: JSON.stringify(report) }));
  const flush = () => {
    timer = 0;
    const entries = [...pending].slice(0, 200);
    pending.clear();
    if (entries.length) emit({ urls: entries.filter(([, format]) => !format).map(([url]) => url), streams: Object.fromEntries(entries.filter(([, format]) => format)) });
  };
  const report = (url, format = '') => {
    if (typeof url !== 'string' || !/^https?:/.test(url) || url.length > 4096 || seen.has(url) || seen.size > 3000) return;
    seen.add(url);
    pending.set(url, format);
    if (!timer) timer = setTimeout(flush, 400);
  };
  const searchText = (text, from) => {
    if (typeof text !== 'string' || text.length < 12 || text.length > 8_000_000) return;
    const start = text.slice(0, 200).trimStart();
    if (from && start.startsWith('#EXTM3U')) report(from, 'hls');
    else if (from && /<MPD[\s>]/.test(start)) report(from, 'dash');
    if (!MEDIA_HINT.test(text)) return;
    const plain = text.replace(/\\u002[fF]/g, '/').replace(/\\u0026/g, '&').replace(/\\u003[dD]/g, '=').replace(/\\\//g, '/');
    for (const match of plain.matchAll(pattern)) report(match[0].replace(/[.,;:]+$/, ''));
  };
  const absolute = (value) => { try { return new URL(String(value), location.href).href; } catch { return ''; } };

  const originalFetch = window.fetch;
  if (typeof originalFetch === 'function') {
    window.fetch = function fetch(...parameters) {
      const promise = originalFetch.apply(this, parameters);
      promise.then((response) => {
        try {
          const type = response.headers.get('content-type') || '';
          const length = Number(response.headers.get('content-length')) || 0;
          if (length > 8_000_000 || /^(video|audio|image|font)\//.test(type) || /octet-stream|protobuf|wasm/.test(type)) return;
          response.clone().text().then((text) => searchText(text, response.url), () => {});
        } catch {}
      }, () => {});
      return promise;
    };
  }
  const xhr = XMLHttpRequest.prototype;
  const originalOpen = xhr.open;
  xhr.open = function open(method, url, ...rest) {
    try {
      this.addEventListener('load', () => {
        try {
          if (this.responseType === '' || this.responseType === 'text') searchText(this.responseText, this.responseURL || absolute(url));
          else if (this.responseType === 'json' && this.response) searchText(JSON.stringify(this.response), '');
        } catch {}
      });
    } catch {}
    return originalOpen.call(this, method, url, ...rest);
  };
  const originalParse = JSON.parse;
  JSON.parse = function parse(text, ...rest) { try { if (typeof text === 'string' && text.length < 2_000_000) searchText(text, ''); } catch {} return originalParse.call(this, text, ...rest); };
  const originalAtob = window.atob;
  window.atob = function atob(data) { const text = originalAtob.call(this, data); try { if (text.length < 1_000_000) searchText(text, ''); } catch {} return text; };

  // The recorder.
  const tracks = [];                 // { mime, parts: Uint8Array[], bytes }
  const trackOf = new WeakMap();     // SourceBuffer -> its track
  let recording = record, ticker = 0;
  const typeOf = (bytes) => (bytes.length > 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3 ? 'video/webm' : 'video/mp4');
  const status = () => {
    const seconds = Math.max(0, ...[...document.querySelectorAll('video, audio')].map((element) => element.currentTime || 0));
    emit({ recording: { tracks: tracks.length, bytes: tracks.reduce((sum, track) => sum + track.bytes, 0), seconds } });
  };
  const source = window.MediaSource && window.MediaSource.prototype;
  if (source) {
    const originalAdd = source.addSourceBuffer;
    source.addSourceBuffer = function addSourceBuffer(mime, ...rest) {
      const buffer = originalAdd.call(this, mime, ...rest);
      try { if (recording) { const track = { mime: String(mime), parts: [], bytes: 0 }; tracks.push(track); trackOf.set(buffer, track); } } catch {}
      return buffer;
    };
  }
  const buffers = window.SourceBuffer && window.SourceBuffer.prototype;
  if (buffers) {
    const originalAppend = buffers.appendBuffer;
    buffers.appendBuffer = function appendBuffer(data, ...rest) {
      try {
        if (recording && data) {
          const bytes = data instanceof ArrayBuffer ? new Uint8Array(data.slice(0)) : new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
          let track = trackOf.get(this);
          if (!track) { track = { mime: typeOf(bytes), parts: [], bytes: 0 }; tracks.push(track); trackOf.set(this, track); }
          track.parts.push(bytes);
          track.bytes += bytes.length;
        }
      } catch {}
      return originalAppend.call(this, data, ...rest);
    };
  }
  const save = () => {
    const title = (document.title || 'video').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').trim().slice(0, 100) || 'video';
    tracks.filter((track) => track.bytes).forEach((track, index) => {
      const audio = track.mime.startsWith('audio/');
      const extension = track.mime.includes('webm') ? (audio ? 'weba' : 'webm') : audio ? 'm4a' : 'mp4';
      const url = URL.createObjectURL(new Blob(track.parts, { type: track.mime.split(';')[0] }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `${title}${tracks.length > 1 ? ` (${audio ? 'audio' : index + 1})` : ''}.${extension}`;
      link.style.display = 'none';
      (document.body || document.documentElement).append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    });
  };
  const finish = () => { recording = false; tracks.length = 0; clearInterval(ticker); ticker = 0; emit({ recording: null }); };
  const start = () => {
    recording = true;
    if (!ticker) ticker = setInterval(status, 1000);
  };
  if (record) start();
  document.addEventListener('ended', (event) => {
    if (recording && event.target instanceof HTMLVideoElement && tracks.some((track) => track.bytes)) { save(); finish(); }
  }, true);
  window[KEY] = {
    action(name, value) {
      if (name === 'record') start();
      else if (name === 'save') { save(); finish(); }
      else if (name === 'stop') finish();
      else if (name === 'speed') for (const element of document.querySelectorAll('video, audio')) { try { element.playbackRate = Math.max(0.25, Math.min(16, Number(value) || 1)); } catch {} }
      return true;
    },
  };
}

/** What the switcher asks of a recording page ('save', 'stop', 'speed' with a value): run in the page's world. */
export function mediaRecorderAction(name, value) {
  const hook = window[Symbol.for('tabazing.search')];
  return !!(hook && hook.action(name, value));
}
