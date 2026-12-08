// What a URL or a response is as media, for the media downloader (the switcher's Downloads list): its kind, format,
// size, quality and file name; and the list's search, filters and sort orders. Pure: no chrome.*, no DOM.
//
// The rules are the ones the open-source media downloaders share (cat-catch, Stream Detector, HLS Downloader,
// Image Downloader, yt-dlp):
//   - a response is media by its Content-Type, else by its file extension (servers send "application/octet-stream");
//   - the pieces of a stream (HLS .ts, DASH .m4s / .cmfv) are not listed: their playlist is (an HLS .m3u8, a DASH .mpd);
//     a piece fetched with a Range (a 206) is a whole file read in parts (Bilibili's .m4s), and is listed;
//   - the size is Content-Range's total (a player reads a file in ranges) before Content-Length;
//   - the name is Content-Disposition's before the URL's, and the page's title when the URL's says nothing ("videoplayback",
//     "master.m3u8", a hash);
//   - the range a player asks for in the URL (Facebook's and Instagram's bytestart / byteend, YouTube's range) is left out:
//     without it the same URL is the whole file;
//   - YouTube's googlevideo.com files are one per format ("itag"), with their size (clen) and length (dur) in the URL.

export const MEDIA_KINDS = Object.freeze(['video', 'audio', 'image', 'subtitle']);
export const STREAM_FORMATS = Object.freeze(['hls', 'dash']);
export const SORT_ORDERS = Object.freeze(['size-desc', 'size-asc', 'name-asc', 'name-desc', 'duration-desc', 'duration-asc']);

const EXTENSIONS = {
  video: ['mp4', 'm4v', 'webm', 'mkv', 'mov', 'avi', 'flv', 'f4v', 'wmv', 'asf', 'ogv', '3gp', '3g2', 'mpg', 'mpeg', 'm2ts', 'mts', 'vob', 'rmvb'],
  audio: ['mp3', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'wav', 'flac', 'weba', 'wma', 'mka', 'aif', 'aiff', 'mid', 'midi', 'amr', 'ac3'],
  image: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'svg', 'bmp', 'ico', 'tif', 'tiff', 'heic', 'heif', 'apng', 'jxl'],
  subtitle: ['vtt', 'srt', 'ass', 'ssa', 'ttml', 'dfxp', 'sbv'],
};
const KIND_OF_FORMAT = new Map([...Object.entries(EXTENSIONS).flatMap(([kind, list]) => list.map((format) => [format, kind])), ['hls', 'video'], ['dash', 'video']]);
const STREAM_EXTENSIONS = { m3u8: 'hls', mpd: 'dash' };
const SEGMENT_EXTENSIONS = new Set(['ts', 'm4s', 'cmfv', 'cmfa', 'cmft', 'm4f', 'fmp4']);
const SEGMENT = 'segment';
const MIME_FORMATS = {
  'video/mp4': 'mp4', 'video/webm': 'webm', 'video/x-matroska': 'mkv', 'video/quicktime': 'mov', 'video/x-flv': 'flv', 'video/ogg': 'ogv',
  'video/3gpp': '3gp', 'video/x-msvideo': 'avi', 'video/x-ms-wmv': 'wmv', 'video/mpeg': 'mpg', 'video/x-m4v': 'm4v', 'application/mp4': 'mp4',
  'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'aac', 'audio/ogg': 'ogg', 'audio/opus': 'opus',
  'audio/webm': 'weba', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav', 'audio/flac': 'flac', 'audio/x-flac': 'flac', 'audio/x-ms-wma': 'wma',
  'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'image/avif': 'avif', 'image/svg+xml': 'svg',
  'image/bmp': 'bmp', 'image/x-icon': 'ico', 'image/vnd.microsoft.icon': 'ico', 'image/tiff': 'tiff', 'image/heic': 'heic', 'image/jxl': 'jxl', 'image/apng': 'apng',
  'text/vtt': 'vtt', 'application/x-subrip': 'srt', 'text/srt': 'srt', 'application/ttml+xml': 'ttml', 'text/x-ssa': 'ssa',
  'application/vnd.apple.mpegurl': 'hls', 'application/x-mpegurl': 'hls', 'audio/mpegurl': 'hls', 'audio/x-mpegurl': 'hls', 'application/dash+xml': 'dash',
  'video/mp2t': SEGMENT, 'video/iso.segment': SEGMENT,
};
// Content types that say nothing: the extension decides.
const VAGUE_TYPES = new Set(['', 'application/octet-stream', 'binary/octet-stream', 'application/binary', 'application/force-download', 'application/download', 'text/plain']);
// A piece of a stream by its name ("seg-12-v1.mp4", "chunk_3.webm", "fragment/45").
const SEGMENT_NAME = /(?:^|[\/_.-])(?:seg(?:ment)?|chunk|frag(?:ment)?|part)[_-]?\d+(?:[_.-]|$)/i;
const SEGMENT_MAX_BYTES = 8 * 1024 * 1024;
// The URL parameters a player adds to read a file in parts; without them the URL is the whole file.
const RANGE_PARAMETERS = ['range', 'rn', 'rbuf', 'bytestart', 'byteend', 'ump', 'srfvp', 'alr', 'cpn'];
// File names that say nothing of what the file is: the page's title is used instead.
const GENERIC_NAME = /^(?:videoplayback|master|index|playlist|manifest|chunklist|prog_index|media|video|audio|stream|main|source|file|download|default|init|hls|dash|output|play|get|v|a|\d+)(?:[_-]?(?:\d+p?|hd|sd|low|high|[a-z]))?$/i;
const HASH_NAME = /^(?=.*\d)[0-9a-z_-]{24,}$/i;

/** A URL's file extension, lower case ('' if it has none). */
export function extensionOf(url) {
  const path = String(url || '').split(/[?#]/)[0];
  const last = path.slice(path.lastIndexOf('/') + 1);
  const dot = last.lastIndexOf('.');
  return dot > 0 && last.length - dot <= 6 ? last.slice(dot + 1).toLowerCase() : '';
}

/** The kind a format is (video, audio, image, subtitle), or null. */
export const kindOfFormat = (format) => KIND_OF_FORMAT.get(format) || null;
export const isStream = (format) => STREAM_FORMATS.includes(format);

/**
 * What a response (or a URL) is as media: { kind, format } (format: a file extension, or 'hls' / 'dash' for a stream),
 * or null when it is not media or is a piece of a stream. `status` 206 (a range) keeps pieces read as a whole file.
 */
export function classify({ url, mime = '', status = 200, size = 0 }) {
  const type = String(mime || '').split(';')[0].trim().toLowerCase();
  const extension = extensionOf(url);
  if (SEGMENT_EXTENSIONS.has(extension) && status !== 206) return null;
  let format = VAGUE_TYPES.has(type) ? null : MIME_FORMATS[type];
  if (format === SEGMENT) return null;
  if (!format && STREAM_EXTENSIONS[extension]) format = STREAM_EXTENSIONS[extension];
  if (!format && (VAGUE_TYPES.has(type) || /^(video|audio|image)\//.test(type) || type.endsWith('/xml') || type === 'text/xml')) {
    if (KIND_OF_FORMAT.has(extension)) format = extension;
    else if (/^(video|audio)\//.test(type)) format = type.slice(6).replace(/^x-/, '').replace(/[^a-z0-9]/g, '').slice(0, 5) || null;
  }
  if (!format && /^image\//.test(type)) format = type.slice(6).replace(/^x-/, '').replace(/[^a-z0-9]/g, '').slice(0, 5) || null;
  if (!format) return null;
  const kind = kindOfFormat(format) || (/^(video|audio|image)\//.test(type) ? type.split('/')[0] : null);
  if (!kind) return null;
  if ((kind === 'video' || kind === 'audio') && !isStream(format) && status !== 206 && SEGMENT_NAME.test(String(url).split('?')[0]) && !(size > SEGMENT_MAX_BYTES)) return null;
  return { kind, format: format === 'jpeg' ? 'jpg' : format };
}

/** A response's whole size in bytes from its headers (Content-Range's total first: a ranged read), or 0. */
export function sizeFromHeaders(headers) {
  const range = headerValue(headers, 'content-range');
  const total = range && /\/\s*(\d+)\s*$/.exec(range);
  if (total) return Number(total[1]);
  const length = Number(headerValue(headers, 'content-length'));
  return Number.isFinite(length) && length > 0 ? length : 0;
}

/** A header's value from webRequest's [{ name, value }] or a fetch Headers, or ''. */
export function headerValue(headers, name) {
  if (!headers) return '';
  if (typeof headers.get === 'function') return headers.get(name) || '';
  const found = headers.find((header) => header && String(header.name).toLowerCase() === name);
  return found ? String(found.value || '') : '';
}

/** The file name a Content-Disposition header gives (filename* first), or ''. */
export function dispositionName(value) {
  const text = String(value || '');
  const extended = /filename\*\s*=\s*(?:[\w-]+)?'[^']*'([^;]+)/i.exec(text);
  if (extended) { try { return decodeURIComponent(extended[1].trim().replace(/^"|"$/g, '')); } catch {} }
  const plain = /filename\s*=\s*("([^"]*)"|[^;]+)/i.exec(text);
  return plain ? (plain[2] !== undefined ? plain[2] : plain[1]).trim() : '';
}

/** The URL without the range a player reads (the whole file), and without its #fragment. */
export function wholeFileUrl(url) {
  try {
    const parsed = new URL(url);
    parsed.hash = '';
    for (const name of RANGE_PARAMETERS) parsed.searchParams.delete(name);
    return parsed.href;
  } catch { return String(url || ''); }
}

// ------------------------------------------------------------------------------------------------- YouTube (googlevideo)
// Height by itag, for the formats YouTube serves (yt-dlp's list); audio itags with their bit rate.
const ITAG_HEIGHTS = {
  18: 360, 22: 720, 133: 240, 134: 360, 135: 480, 136: 720, 137: 1080, 160: 144, 264: 1440, 266: 2160, 298: 720, 299: 1080,
  278: 144, 242: 240, 243: 360, 244: 480, 247: 720, 248: 1080, 271: 1440, 313: 2160, 302: 720, 303: 1080, 308: 1440, 315: 2160, 272: 4320,
  394: 144, 395: 240, 396: 360, 397: 480, 398: 720, 399: 1080, 400: 1440, 401: 2160, 402: 4320, 571: 4320,
};
const ITAG_AUDIO = { 139: 48, 140: 128, 141: 256, 249: 50, 250: 70, 251: 160, 599: 30, 600: 35, 256: 192, 258: 384, 327: 256, 338: 480 };
const ITAG_WITH_SOUND = new Set([17, 18, 22, 36, 43, 59, 78]);

/**
 * Advertising networks' servers: their video ads (pre-rolls, banners that play) aren't what a page is about. The hosts of the
 * networks video ads come from on video sites (trafficjunky / adtng: the Aylo sites'; exoclick, juicyads, …; Google's IMA).
 */
const AD_HOST = /(?:^|\.)(?:adtng\.com|trafficjunky\.(?:net|com)|doubleclick\.net|googlesyndication\.com|2mdn\.net|imasdk\.googleapis\.com|googleadservices\.com|adnxs\.com|exoclick\.com|exosrv\.com|exdynsrv\.com|juicyads\.com|tsyndicate\.com|magsrv\.com|spotxcdn\.com|spotxchange\.com|springserve\.com|innovid\.com|adsrvr\.org|teads\.tv|vidazoo\.com|aniview\.com|tremorhub\.com|serving-sys\.com|flashtalking\.com|moatads\.com|realsrv\.com)$/i;

/** Whether a URL is an advertising network's (its file an ad). */
export function isAdMedia(url) {
  try { return AD_HOST.test(new URL(url).hostname); } catch { return false; }
}

/**
 * A googlevideo.com file: { key, url (the whole file), itag, size, duration, format, height, bitrate, videoOnly, audioOnly },
 * null when the URL isn't one, or { skip: true } when it can't be downloaded as a file (SABR streams, no itag).
 */
export function googleVideo(url) {
  let parsed;
  try { parsed = new URL(url); } catch { return null; }
  if (!/(^|\.)googlevideo\.com$/.test(parsed.hostname) || !parsed.pathname.startsWith('/videoplayback')) return null;
  const parameters = parsed.searchParams;
  const itag = Number(parameters.get('itag'));
  if (parameters.has('sabr') || !itag) return { skip: true };
  const mime = parameters.get('mime') || '';
  const audioOnly = mime.startsWith('audio/') || Object.hasOwn(ITAG_AUDIO, itag);
  const format = audioOnly ? (mime.includes('webm') ? 'weba' : 'm4a') : mime.includes('webm') ? 'webm' : 'mp4';
  return {
    key: `youtube:${parameters.get('id') || parsed.pathname}:${itag}`,
    url: wholeFileUrl(url),
    itag,
    size: Number(parameters.get('clen')) || 0,
    duration: Number(parameters.get('dur')) || 0,
    format,
    height: audioOnly ? 0 : ITAG_HEIGHTS[itag] || 0,
    bitrate: audioOnly ? ITAG_AUDIO[itag] || 0 : 0,
    audioOnly,
    videoOnly: !audioOnly && !ITAG_WITH_SOUND.has(itag),
  };
}

// ---------------------------------------------------------------------------------------------------------- URLs in text
const MEDIA_URL = /https?:\/\/[^\s"'<>`\\{}|^]+?\.(?:m3u8|mpd|mp4|m4v|webm|mkv|mov|flv|m4a|mp3|aac|ogg|oga|opus|flac|wav|vtt|srt)(?=[?#"'\s<>`\\,;)\]}]|$)(?:[?#][^\s"'<>`\\]*)?/gi;
/** The media URL pattern's source, for the functions run in pages (utils/media-scan.js), which can import nothing. */
export const MEDIA_URL_PATTERN = MEDIA_URL.source;

/** The media URLs written in a text (a script, a JSON answer), escaped as JSON writes them or not. */
export function mediaUrlsIn(text, limit = 100) {
  const plain = String(text || '').slice(0, 4_000_000)
    .replace(/\\u002[fF]/g, '/').replace(/\\u0026/g, '&').replace(/\\u003[dD]/g, '=').replace(/\\\//g, '/').replace(/&amp;/g, '&');
  const found = new Set();
  for (const match of plain.matchAll(MEDIA_URL)) {
    found.add(match[0].replace(/[.,;:]+$/, ''));
    if (found.size >= limit) break;
  }
  return [...found];
}

// ---------------------------------------------------------------------------------------------------------------- names
/** A name a file may have on every system: no \ / : * ? " < > |, no control characters, no dots or spaces at its ends. */
export function safeFileName(name, max = 120) {
  // eslint-disable-next-line no-control-regex
  let clean = String(name || '').replace(/[\\/:*?"<>|\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^[.\s]+|[.\s]+$/g, '');
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(clean)) clean += '_';
  return clean.slice(0, max).trim();
}

/** A folder below the Downloads folder as the downloads API takes it: "a/b", without "..", "." or a leading slash. */
export function safeFolder(folder) {
  return String(folder || '').split(/[\\/]+/).map((part) => safeFileName(part, 60)).filter((part) => part && part !== '..' && part !== '.').join('/');
}

/**
 * The name (without ".zip") of a ZIP of files from a page: its site, its title and the day, "example.com - Cats - 2026-12-08"
 * (the title left out when it is only the site's name again).
 */
export function zipName({ url = '', title = '' } = {}, when = new Date()) {
  let site = '';
  try { site = /^https?:$/.test(new URL(url).protocol) ? new URL(url).hostname.replace(/^www\./, '') : ''; } catch {}
  const day = `${when.getFullYear()}-${String(when.getMonth() + 1).padStart(2, '0')}-${String(when.getDate()).padStart(2, '0')}`;
  const heading = safeFileName(title, 80);
  const sameAsSite = heading && site && site.split('.')[0].toLowerCase() === heading.toLowerCase();
  return safeFileName([site, sameAsSite ? '' : heading, day].filter(Boolean).join(' - '));
}

/** A file name's [base, extension] ("a.b.mp4" -> ['a.b', 'mp4']). */
export function splitName(name) {
  const text = String(name || '');
  const dot = text.lastIndexOf('.');
  return dot > 0 && text.length - dot <= 6 ? [text.slice(0, dot), text.slice(dot + 1).toLowerCase()] : [text, ''];
}

/** The name a found file is shown and saved with (no extension): Content-Disposition's, the URL's, or else the page's title. */
export function mediaName({ url, disposition = '', title = '' }) {
  let base = splitName(dispositionName(disposition))[0];
  if (!base) {
    let last = String(url || '').split(/[?#]/)[0];
    last = last.slice(last.lastIndexOf('/') + 1);
    try { last = decodeURIComponent(last); } catch {}
    base = String(url).startsWith('data:') ? '' : splitName(last)[0];
  }
  base = safeFileName(base);
  if (!base || GENERIC_NAME.test(base) || HASH_NAME.test(base)) base = safeFileName(title) || base || 'media';
  return base;
}

/** The extension a file of this item is saved with (a stream's is its parts', known once read: mp4 until then). */
export function extensionFor(item) {
  if (item.extension) return item.extension;
  if (isStream(item.format)) return item.kind === 'audio' ? 'm4a' : 'mp4';
  return item.format === 'jpeg' ? 'jpg' : item.format;
}

/** The token names a name pattern may use: {name} {title} {site} {quality} {index} {date} {kind}. */
export const NAME_TOKENS = Object.freeze(['name', 'title', 'site', 'quality', 'index', 'date', 'kind']);

/** A name pattern filled in for one file ("{site} - {name}" -> "youtube.com - Cats"), made safe, without extension. */
export function fillPattern(pattern, values) {
  const filled = String(pattern || '{name}').replace(/\{(\w+)\}/g, (all, token) => (NAME_TOKENS.includes(token) ? String(values[token] ?? '') : all));
  return safeFileName(filled) || safeFileName(values.name) || 'media';
}

/** "1080p" for a video's height, "128 kbps" for an audio bit rate, '' when neither is known. */
export function qualityOf({ height = 0, bitrate = 0, kind = 'video' }) {
  if (kind !== 'audio' && height > 0) return `${height}p`;
  if (bitrate > 0) return `${Math.round(bitrate)} kbps`;
  return '';
}

// --------------------------------------------------------------------------------------------------- one item, merged
/** The key two finds of the same file share: its whole-file URL (a googlevideo file: its video and format). */
export function mediaKey(url) {
  const youtube = googleVideo(url);
  if (youtube && youtube.key) return youtube.key;
  return wholeFileUrl(url);
}

const KEEP_LARGER = ['size', 'duration', 'width', 'height', 'bitrate'];
const KEEP_FIRST = ['thumbnail', 'disposition', 'mime', 'quality', 'title', 'frameId', 'extension', 'name'];
const KEEP_EITHER = ['videoOnly', 'audioOnly', 'live', 'protected', 'recordable', 'estimated'];

/** Two finds of one file as one: what either knows (the larger size, the first thumbnail...). Both left as they were. */
export function mergeMedia(first, second) {
  if (!first) return { ...second };
  const merged = { ...first };
  for (const field of KEEP_LARGER) if ((second[field] || 0) > (merged[field] || 0)) merged[field] = second[field];
  for (const field of KEEP_FIRST) if (!merged[field] && second[field]) merged[field] = second[field];
  for (const field of KEEP_EITHER) if (second[field]) merged[field] = true;
  if (merged.estimated && second.size && !second.estimated) { merged.size = second.size; merged.estimated = false; }
  if (second.variants && !merged.variants) merged.variants = second.variants;
  if (second.audioTracks && !merged.audioTracks) merged.audioTracks = second.audioTracks;
  merged.sources = [...new Set([...(first.sources || []), ...(second.sources || [])])];
  merged.found = Math.min(first.found || Infinity, second.found || Infinity);
  if (!Number.isFinite(merged.found)) delete merged.found;
  return merged;
}

/** The file a data: URL holds, as a Blob (an extension page may not fetch one: its policy allows only the web). */
export function blobOfDataUrl(url) {
  const match = /^data:([^,]*?)(;base64)?,(.*)$/is.exec(String(url || ''));
  if (!match) return null;
  const type = match[1].split(';')[0] || 'text/plain';
  if (!match[2]) {
    let text = match[3];
    try { text = decodeURIComponent(text); } catch {}
    return new Blob([text], { type });
  }
  try {
    const binary = atob(match[3].replace(/\s+/g, ''));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], { type });
  } catch { return null; }
}

// -------------------------------------------------------------------------------------------- the list: search, sort
/**
 * The items the list shows: of these kinds, with every searched word in their name, format, site or quality (a link's text
 * and address too), and within the filters (`minDuration`: seconds, for what plays; `providers`: the sites whose rows they
 * are; `hideDownloaded`; `bestOnly`: one row for each site's video, its best: bestOfEach; `types`: a link's, SVG's or icon's
 * type; `place`: 'same' or 'other', the page's site or another's).
 */
export function filterMedia(items, { kinds = null, query = '', formats = null, minSize = 0, minHeight = 0, minDuration = 0, sources = null, providers = null, hideDownloaded = false, bestOnly = false, types = null, place = '' } = {}) {
  const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  const best = bestOnly ? bestOfEach(items) : null;
  return items.filter((item) => {
    if (kinds && kinds.size && !kinds.has(item.kind)) return false;
    if (best && !best.has(item)) return false;
    if (formats && formats.size && !formats.has(item.format)) return false;
    if (minSize > 0 && !(item.size >= minSize)) return false;
    if (minHeight > 0 && item.kind !== 'audio' && item.kind !== 'subtitle' && !(item.height >= minHeight)) return false;
    if (minDuration > 0 && (item.kind === 'video' || item.kind === 'audio') && !(item.duration >= minDuration)) return false;
    if (sources && sources.size && !(item.sources || []).some((source) => sources.has(source))) return false;
    if (providers && providers.size && !providers.has(item.provider)) return false;
    if (hideDownloaded && item.downloaded) return false;
    if (types && types.size && !types.has(item.type)) return false;
    if (place && (place === 'other') !== (item.external === true)) return false;
    if (!words.length) return true;
    const address = item.kind === 'link' || item.kind === 'archive' ? item.url : hostOf(item.url);
    const text = `${item.name} ${item.format} ${address} ${item.quality || ''} ${extensionFor(item)} ${item.text || ''}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

const hostOf = (url) => { try { return new URL(url).hostname; } catch { return ''; } };

/** The items in a sort order (SORT_ORDERS). What isn't known (a size, a length) goes last either way; ties keep their order. */
export function sortMedia(items, order = 'size-desc', lang = 'en') {
  const [field, direction] = String(order).split('-');
  const sign = direction === 'asc' ? 1 : -1;
  const collator = new Intl.Collator(lang, { numeric: true, sensitivity: 'base' });
  const indexed = items.map((item, index) => ({ item, index }));
  indexed.sort((a, b) => {
    let result;
    if (field === 'name') result = sign * collator.compare(a.item.name || '', b.item.name || '');
    else {
      const first = Number(a.item[field]) || 0, second = Number(b.item[field]) || 0;
      if (!first !== !second) return first ? -1 : 1;
      result = sign * (first - second);
    }
    return result || a.index - b.index;
  });
  return indexed.map((entry) => entry.item);
}

/** How many items there are of each kind: { video, audio, image, subtitle }. */
export function countKinds(items) {
  const counts = Object.fromEntries(MEDIA_KINDS.map((kind) => [kind, 0]));
  for (const item of items) if (Object.hasOwn(counts, item.kind)) counts[item.kind]++;
  return counts;
}

// ------------------------------------------------------------------------------------------------------- the best one
// Which of two is better: one that isn't live (a live stream never ends), then a video with its sound (in the file or
// beside it), the tallest (a stream: its tallest quality), the largest, the highest bit rate; a sound: its bit rate, its size.
const tallest = (item) => Math.max(Number(item.height) || 0, ...(Array.isArray(item.variants) ? item.variants.map((variant) => Number(variant && variant.height) || 0) : []));
const rankOf = (item) => (item.kind === 'audio'
  ? [item.live ? 0 : 1, Number(item.bitrate) || 0, Number(item.size) || 0]
  : [item.live ? 0 : 1, !item.videoOnly || item.audio ? 1 : 0, tallest(item), Number(item.size) || 0, Number(item.bitrate) || 0]);
function isBetter(first, second) {
  const a = rankOf(first), b = rankOf(second);
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

/** The best item of a kind ('video' or 'audio') to save at once: not a player's stream (recorded instead) nor DRM-protected; or null. */
export function bestMedia(items, kind) {
  let best = null;
  for (const item of items) {
    if (item.kind !== kind || item.format === 'mse' || item.protected) continue;
    if (!best || isBetter(item, best)) best = item;
  }
  return best;
}

/**
 * The items left when each site's video keeps only its best version (a set): its best video row and its best sound row
 * (a site's rows share `provider:id` at the start of their keys). Its subtitles, and what no site gave, all stay.
 */
export function bestOfEach(items) {
  const best = new Map(), kept = new Set();
  for (const item of items) {
    if (!item.provider || (item.kind !== 'video' && item.kind !== 'audio')) { kept.add(item); continue; }
    const group = `${String(item.key).split(':').slice(0, 2).join(':')}:${item.kind}`;
    const current = best.get(group);
    if (!current || isBetter(item, current)) best.set(group, item);
  }
  for (const item of best.values()) kept.add(item);
  return kept;
}

// ------------------------------------------------------------------------------------------------------ the list, saved
const webLinked = (items) => items.filter((item) => /^https?:\/\//i.test(item.url || ''));
const oneLine = (text) => String(text ?? '').replace(/[\r\n]+/g, ' ').trim();

/** The items as an M3U playlist a player opens (VLC, mpv…): each one's length, name and address. */
export function playlistText(items) {
  const lines = ['#EXTM3U'];
  for (const item of webLinked(items)) lines.push(`#EXTINF:${Math.round(Number(item.duration) || -1)},${oneLine(item.name)}`, item.url);
  return lines.join('\n') + '\n';
}

/** The items as a CSV table (a spreadsheet): name, kind, format, quality, length in seconds, size in bytes, address. */
export function csvText(items) {
  // (A cell starting with = + - @ would be run as a formula by a spreadsheet: a ' before it keeps it text.)
  const cell = (value) => { const text = oneLine(value); return `"${(/^[=+\-@]/.test(text) ? "'" + text : text).replace(/"/g, '""')}"`; };
  const rows = [['name', 'kind', 'format', 'quality', 'duration', 'size', 'url']];
  for (const item of webLinked(items)) rows.push([item.name, item.kind, item.format, item.quality || '', Math.round(Number(item.duration) || 0) || '', Number(item.size) || '', item.url]);
  return rows.map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';
}

// ------------------------------------------------------------------------------------------------------------- numbers
const BYTE_UNITS = ['byte', 'kilobyte', 'megabyte', 'gigabyte', 'terabyte'];
/** "4.2 MB" (or "4.2 MB/s" `perSecond`) in the language shown. */
export function formatBytes(bytes, lang = 'en', perSecond = false) {
  let value = Math.max(0, Number(bytes) || 0), unit = 0;
  while (value >= 1000 && unit < BYTE_UNITS.length - 1) { value /= 1000; unit++; }
  return new Intl.NumberFormat(lang, { style: 'unit', unit: BYTE_UNITS[unit] + (perSecond ? '-per-second' : ''), unitDisplay: 'short', maximumFractionDigits: unit && value < 100 ? 1 : 0 }).format(value);
}

/** A length as a clock shows it: "0:42", "3:05", "1:02:03". */
export function formatDuration(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const hours = Math.floor(total / 3600), minutes = Math.floor((total % 3600) / 60), rest = String(total % 60).padStart(2, '0');
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
}

// ---------------------------------------------------------------------------------------------------------- conversion
// (Here, not in utils/convert.js, so the switcher can offer the choices without loading Mediabunny.)
/**
 * The formats a file can be converted to (utils/convert.js), as file extensions: video ones for videos, audio ones for
 * both. (No FLAC: browsers don't encode it. A FLAC file is still kept as FLAC when cut or tagged.)
 */
export const CONVERT_FORMATS = Object.freeze({ video: ['mp4', 'mov', 'mkv', 'webm'], audio: ['m4a', 'mp3', 'opus', 'wav'] });

// What the downloader's files are called (extensions, and its stream formats: HLS saves .ts or fMP4, DASH fMP4).
const VIDEO_SOURCES = ['mp4', 'm4v', 'mov', 'mkv', 'webm', 'ts', 'm2ts', 'mts', 'hls', 'dash'];
const AUDIO_SOURCES = ['m4a', 'mp3', 'aac', 'ogg', 'oga', 'opus', 'wav', 'flac', 'weba'];

/**
 * Whether converting a file of format `from` (its extension, or the downloader's 'hls' / 'dash') to `to` makes sense:
 * `to` is one of CONVERT_FORMATS, not the file's own format, and no video format for a file that has no picture
 * (an audio format, or `kind` 'audio').
 */
export function canConvert(from, to, kind) {
  const source = String(from || '').toLowerCase();
  if (!VIDEO_SOURCES.includes(source) && !AUDIO_SOURCES.includes(source)) return false;
  if (source === to) return false;
  if (CONVERT_FORMATS.audio.includes(to)) return true;
  return CONVERT_FORMATS.video.includes(to) && kind !== 'audio' && !AUDIO_SOURCES.includes(source);
}
