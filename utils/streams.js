// HLS (.m3u8) and DASH (.mpd) playlists read, for the media downloader: which qualities a stream has, how long it is,
// about how large each quality is, and the list of parts to fetch for one. Pure: no chrome.*, no DOM (the service
// worker has no DOMParser, so a DASH manifest is read by the small XML reader below).
//
// As HLS Downloader, Stream Detector and yt-dlp do it: a master playlist's variants (#EXT-X-STREAM-INF) and its
// separate audio and subtitle tracks (#EXT-X-MEDIA); a media playlist's parts with their byte ranges, init section
// (#EXT-X-MAP) and keys (#EXT-X-KEY: AES-128 is decrypted, SAMPLE-AES and DRM key formats can't be); a DASH
// representation's parts from its SegmentTemplate ($Number$ / $Time$, with or without a SegmentTimeline), its
// SegmentList, or its one BaseURL file. ContentProtection marks a DASH stream as protected (DRM).

const attributeList = (text) => {
  const attributes = {};
  for (const match of String(text).matchAll(/([A-Z0-9-]+)=("[^"]*"|[^,]*)/g)) attributes[match[1]] = match[2].replace(/^"|"$/g, '');
  return attributes;
};

// A child of a playlist signed for CloudFront (Loom...) needs the same signature, which its address doesn't repeat.
const SIGNED = ['Signature', 'Key-Pair-Id'];
const resolve = (url, base) => {
  let child;
  try { child = new URL(url, base); } catch { return url; }
  try {
    const parent = new URL(base);
    if (SIGNED.every((name) => parent.searchParams.has(name)) && !child.searchParams.has('Signature') && child.origin === parent.origin) {
      for (const [name, value] of parent.searchParams) if (!child.searchParams.has(name)) child.searchParams.append(name, value);
    }
  } catch {}
  return child.href;
};

/** An "<length>@<offset>" byte range: { offset, length }; `next` is where the previous range ended. */
function byteRange(text, next) {
  const [length, offset] = String(text).split('@');
  return { offset: offset !== undefined ? Number(offset) : next, length: Number(length) };
}

// Copy protection (DRM) by the key system a playlist's key format, a manifest's ContentProtection scheme or a page's
// requestMediaKeySystemAccess names. 'cenc' is the common encryption a DASH manifest marks without naming its system.
const KEY_SYSTEMS = [
  ['widevine', /edef8ba9-79d6-4ace-a3c8-27dcd51d21ed|com\.widevine/i],
  ['playready', /9a04f079-9840-4286-ab92-e65be0885f95|playready/i],
  ['fairplay', /94ce86fb-07ff-4f43-adb8-93d2fa968ca2|com\.apple\.(?:streamingkeydelivery|fps)|^skd:/i],
  ['clearkey', /e2719d58-a985-b3c9-781a-b030af78d30e|1077efec-c0b2-4d02-ace3-3c1e52e2fb4b|clearkey/i],
  ['cenc', /urn:mpeg:dash:mp4protection:2011/i],
];
/** The DRM system a key format, scheme id or key system names: 'widevine', 'playready', 'fairplay', 'clearkey', 'cenc' or ''. */
export function keySystemOf(text) {
  const found = KEY_SYSTEMS.find(([, pattern]) => pattern.test(String(text || '')));
  return found ? found[0] : '';
}
/** The systems named, each once; the unnamed 'cenc' only when no other is. */
export function drmSystems(names) {
  const unique = [...new Set(names.filter(Boolean))];
  return unique.length > 1 ? unique.filter((name) => name !== 'cenc') : unique;
}
// An #EXT-X-KEY or #EXT-X-SESSION-KEY: AES-128 with the plain key format is not DRM (its key is a file anyone can fetch);
// SAMPLE-AES, SAMPLE-AES-CTR, ISO-23001-7 (common encryption) or a DRM key format is.
function hlsKey(attributes, baseUrl) {
  const method = attributes.METHOD || 'NONE';
  const format = attributes.KEYFORMAT || 'identity';
  if (method === 'NONE') return null;
  if (method === 'AES-128' && format === 'identity' && attributes.URI) return { method, url: resolve(attributes.URI, baseUrl), iv: attributes.IV || '' };
  return { method, drm: keySystemOf(format) || keySystemOf(attributes.URI) || (method === 'AES-128' ? 'unknown' : 'sample-aes') };
}

/** Whether a text is an HLS playlist. */
export const isM3u8 = (text) => /^\s*#EXTM3U/.test(String(text || ''));
/** Whether a text is a DASH manifest. */
export const isMpd = (text) => /<MPD[\s>]/.test(String(text || '').slice(0, 4000));

/**
 * An HLS playlist:
 *   master: { type: 'master', variants: [{ url, bandwidth, width, height, frameRate, codecs, audio, subtitles }],
 *             audios: [{ url, group, name, language, default, autoselect, channels, characteristics }],
 *             subtitles: [{ url, group, name, language, default, forced, characteristics }], drm: [systems] }
 *   media:  { type: 'media', segments: [{ url, duration, sequence, discontinuity (its count so far), range?, key?, map? }],
 *             duration, live, protected, drm: [systems], fmp4, targetDuration, mediaSequence }
 * A part after #EXT-X-DISCONTINUITY counts one more (from #EXT-X-DISCONTINUITY-SEQUENCE): its timestamps start afresh.
 */
export function parseM3u8(text, baseUrl) {
  const lines = String(text || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (!lines.length || !lines[0].startsWith('#EXTM3U')) throw new Error('not an HLS playlist');
  if (lines.some((line) => line.startsWith('#EXT-X-STREAM-INF'))) {
    const variants = [], audios = [], subtitles = [], drm = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.startsWith('#EXT-X-STREAM-INF:')) {
        const attributes = attributeList(line.slice(18));
        let j = i + 1;
        while (j < lines.length && lines[j].startsWith('#')) j++;
        if (j >= lines.length) break;
        const [width, height] = (attributes.RESOLUTION || '').split('x').map(Number);
        variants.push({
          url: resolve(lines[j], baseUrl), bandwidth: Number(attributes['AVERAGE-BANDWIDTH'] || attributes.BANDWIDTH) || 0,
          width: width || 0, height: height || 0, frameRate: Number(attributes['FRAME-RATE']) || 0, codecs: attributes.CODECS || '',
          audio: attributes.AUDIO || '', subtitles: attributes.SUBTITLES || '',
        });
        i = j;
      } else if (line.startsWith('#EXT-X-MEDIA:')) {
        const attributes = attributeList(line.slice(13));
        if (!attributes.URI) continue;
        const track = {
          url: resolve(attributes.URI, baseUrl), group: attributes['GROUP-ID'] || '', name: attributes.NAME || '', language: attributes.LANGUAGE || '',
          default: attributes.DEFAULT === 'YES', characteristics: attributes.CHARACTERISTICS || '',
        };
        if (attributes.TYPE === 'AUDIO') audios.push({ ...track, autoselect: attributes.AUTOSELECT === 'YES', channels: parseInt(attributes.CHANNELS, 10) || 0 });
        else if (attributes.TYPE === 'SUBTITLES') subtitles.push({ ...track, forced: attributes.FORCED === 'YES' });
      } else if (line.startsWith('#EXT-X-SESSION-KEY:')) {
        const key = hlsKey(attributeList(line.slice(19)), baseUrl);
        if (key && key.drm) drm.push(key.drm);
      }
    }
    variants.sort((a, b) => b.height - a.height || b.bandwidth - a.bandwidth);
    return { type: 'master', variants, audios, subtitles, drm: drmSystems(drm) };
  }
  const segments = [], drm = [];
  let duration = 0, sequence = 0, key = null, map = null, next = 0, range = null, length = 0, live = true, isProtected = false, targetDuration = 0, fmp4 = false;
  let discontinuity = 0, mediaSequence = 0;
  for (const line of lines) {
    if (line.startsWith('#EXT-X-MEDIA-SEQUENCE:')) mediaSequence = sequence = Number(line.slice(22)) || 0;
    else if (line.startsWith('#EXT-X-DISCONTINUITY-SEQUENCE:')) discontinuity = Number(line.slice(30)) || 0;
    else if (line === '#EXT-X-DISCONTINUITY') discontinuity++;
    else if (line.startsWith('#EXT-X-TARGETDURATION:')) targetDuration = Number(line.slice(22)) || 0;
    else if (line.startsWith('#EXTINF:')) length = parseFloat(line.slice(8)) || 0;
    else if (line.startsWith('#EXT-X-BYTERANGE:')) range = byteRange(line.slice(17), next);
    else if (line === '#EXT-X-ENDLIST') live = false;
    else if (line.startsWith('#EXT-X-PLAYLIST-TYPE:VOD')) live = false;
    else if (line.startsWith('#EXT-X-KEY:')) {
      key = hlsKey(attributeList(line.slice(11)), baseUrl);
      if (key && key.drm) { isProtected = true; drm.push(key.drm); }
    } else if (line.startsWith('#EXT-X-MAP:')) {
      const attributes = attributeList(line.slice(11));
      map = { url: resolve(attributes.URI, baseUrl), ...(attributes.BYTERANGE ? { range: byteRange(attributes.BYTERANGE, 0) } : {}) };
      fmp4 = true;
    } else if (!line.startsWith('#')) {
      const segment = { url: resolve(line, baseUrl), duration: length, sequence: sequence++, discontinuity };
      if (range) { segment.range = range; next = range.offset + range.length; range = null; }
      if (key) segment.key = key;
      if (map) segment.map = map;
      segments.push(segment);
      duration += length;
      length = 0;
    }
  }
  if (!fmp4 && segments.some((segment) => /\.(m4s|mp4|cmfv|cmfa|m4f)(\?|$)/i.test(segment.url))) fmp4 = true;
  return { type: 'media', segments, duration, live, protected: isProtected, drm: drmSystems(drm), fmp4, targetDuration, mediaSequence };
}

/** The 16-byte IV of an AES-128 HLS part: its key's IV, else its sequence number (big-endian). */
export function segmentIv(segment) {
  const iv = new Uint8Array(16);
  const hex = segment.key && segment.key.iv ? segment.key.iv.replace(/^0x/i, '').padStart(32, '0') : '';
  if (hex) { for (let i = 0; i < 16; i++) iv[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16); return iv; }
  let number = segment.sequence || 0;
  for (let i = 15; i >= 12 && number > 0; i--) { iv[i] = number & 0xff; number = Math.floor(number / 256); }
  return iv;
}

// ------------------------------------------------------------------------------------------------------------- XML
/** A small XML reader (elements, attributes, text; no DTDs): { name, attributes, children, text }. Prefixes are dropped. */
export function parseXml(text) {
  const source = String(text || '');
  const root = { name: '#document', attributes: {}, children: [], text: '' };
  const stack = [root];
  const tag = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<[?!][^>]*>|<\/\s*([^\s>]+)\s*>|<\s*([^\s/>]+)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>|([^<]+)/g;
  for (const match of source.matchAll(tag)) {
    const top = stack[stack.length - 1];
    if (match[1] !== undefined) top.text += match[1];
    else if (match[2]) { if (stack.length > 1) stack.pop(); }
    else if (match[3]) {
      const element = { name: match[3].replace(/^.*:/, ''), attributes: {}, children: [], text: '' };
      for (const attribute of match[4].matchAll(/([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) {
        element.attributes[attribute[1].replace(/^.*:/, '')] = decodeEntities(attribute[3] !== undefined ? attribute[3] : attribute[4]);
      }
      top.children.push(element);
      if (!match[5]) stack.push(element);
    } else if (match[6] !== undefined) top.text += decodeEntities(match[6]);
  }
  return root;
}
const decodeEntities = (text) => text.replace(/&(lt|gt|quot|apos|amp|#\d+|#x[0-9a-f]+);/gi, (all, name) => {
  const named = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }[name.toLowerCase()];
  if (named) return named;
  return String.fromCodePoint(name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : Number(name.slice(1)));
});
const childrenNamed = (element, name) => (element ? element.children.filter((child) => child.name === name) : []);
const childNamed = (element, name) => childrenNamed(element, name)[0] || null;

/** An ISO 8601 duration ("PT1H2M3.5S") in seconds. */
export function isoDuration(text) {
  const match = /^P(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(String(text || '').trim());
  if (!match) return 0;
  return (Number(match[1]) || 0) * 86400 + (Number(match[2]) || 0) * 3600 + (Number(match[3]) || 0) * 60 + (Number(match[4]) || 0);
}

// ------------------------------------------------------------------------------------------------------------- DASH
const fillTemplate = (template, values) => String(template).replace(/\$(RepresentationID|Bandwidth|Number|Time)(?:%0(\d+)d)?\$|\$\$/g, (all, name, width) => {
  if (!name) return '$';
  const value = String(values[name]);
  return width ? value.padStart(Number(width), '0') : value;
});
const rangeOf = (text) => {
  const [start, end] = String(text || '').split('-').map(Number);
  return Number.isFinite(start) && Number.isFinite(end) ? { offset: start, length: end - start + 1 } : null;
};

/** The BaseURL an element adds to its parent's. */
const baseOf = (element, parentBase) => {
  const base = childNamed(element, 'BaseURL');
  return base && base.text.trim() ? resolve(base.text.trim(), parentBase) : parentBase;
};

/**
 * A DASH manifest: { duration, live, protected, drm: [systems], minimumUpdatePeriod, timeShiftBufferDepth (seconds),
 * representations: [{ id, kind, mime, codecs, bandwidth, width, height, frameRate, language, label, role, channels, protected,
 * drm, url? (one file), segments? [{ url, range?, number?, time?, init? }] (the init section first) }] }, video ones highest
 * first. A live (dynamic) one's parts are those its timeline lists, or for a template by number those that are out `now`
 * (from availabilityStartTime, as far back as its time shift buffer reaches).
 */
export function parseMpd(text, baseUrl, { now = Date.now() } = {}) {
  const mpd = childNamed(parseXml(text), 'MPD');
  if (!mpd) throw new Error('not a DASH manifest');
  const live = mpd.attributes.type === 'dynamic';
  const duration = isoDuration(mpd.attributes.mediaPresentationDuration);
  const timing = {
    live, now, availabilityStart: Date.parse(mpd.attributes.availabilityStartTime || '') || 0,
    timeShiftBufferDepth: isoDuration(mpd.attributes.timeShiftBufferDepth), minimumUpdatePeriod: isoDuration(mpd.attributes.minimumUpdatePeriod),
  };
  const mpdBase = baseOf(mpd, baseUrl);
  const period = childrenNamed(mpd, 'Period')[0];
  const head = { duration, live, minimumUpdatePeriod: timing.minimumUpdatePeriod, timeShiftBufferDepth: timing.timeShiftBufferDepth };
  if (!period) return { ...head, protected: false, drm: [], representations: [] };
  const periodDuration = isoDuration(period.attributes.duration) || duration;
  timing.periodStart = isoDuration(period.attributes.start);
  const periodBase = baseOf(period, mpdBase);
  const representations = [];
  const systems = [];
  const protectionOf = (element) => childrenNamed(element, 'ContentProtection').map((protection) => keySystemOf(protection.attributes.schemeIdUri) || 'unknown');
  for (const set of childrenNamed(period, 'AdaptationSet')) {
    const setBase = baseOf(set, periodBase);
    const setDrm = protectionOf(set);
    const label = (childNamed(set, 'Label') || {}).text || set.attributes.label || '';
    const role = (childNamed(set, 'Role') || { attributes: {} }).attributes.value || '';
    for (const representation of childrenNamed(set, 'Representation')) {
      const attributes = { ...set.attributes, ...representation.attributes };
      const mime = attributes.mimeType || '';
      const contentType = set.attributes.contentType || mime.split('/')[0];
      const kind = contentType === 'audio' ? 'audio' : contentType === 'video' ? 'video' : contentType === 'text' || /vtt|ttml|stpp|wvtt/.test(attributes.codecs || mime) ? 'subtitle' : contentType === 'image' ? 'image' : 'video';
      const drm = drmSystems([...setDrm, ...protectionOf(representation)]);
      systems.push(...drm);
      const base = baseOf(representation, setBase);
      const channels = childNamed(representation, 'AudioChannelConfiguration') || childNamed(set, 'AudioChannelConfiguration');
      const [numerator, denominator] = String(attributes.frameRate || '').split('/').map(Number);
      const entry = {
        id: attributes.id || '', kind, mime, codecs: attributes.codecs || '', bandwidth: Number(attributes.bandwidth) || 0,
        width: Number(attributes.width) || 0, height: Number(attributes.height) || 0, frameRate: numerator ? Math.round((numerator / (denominator || 1)) * 100) / 100 : 0,
        language: attributes.lang || '', label: label.trim(), role, channels: channels ? parseInt(channels.attributes.value, 10) || 0 : 0, protected: drm.length > 0, drm,
      };
      const template = mergedElement(childNamed(set, 'SegmentTemplate'), childNamed(representation, 'SegmentTemplate'));
      const list = childNamed(representation, 'SegmentList') || childNamed(set, 'SegmentList');
      if (template) entry.segments = templateSegments(template, entry, base, periodDuration, timing);
      else if (list) entry.segments = listSegments(list, base);
      else entry.url = base;
      representations.push(entry);
    }
  }
  representations.sort((a, b) => b.height - a.height || b.bandwidth - a.bandwidth);
  const drm = drmSystems(systems);
  return { ...head, duration: periodDuration || duration, protected: drm.length > 0, drm, representations };
}

/** A SegmentTemplate with what its AdaptationSet's says and its Representation's doesn't. */
function mergedElement(outer, inner) {
  if (!outer && !inner) return null;
  return { attributes: { ...(outer ? outer.attributes : {}), ...(inner ? inner.attributes : {}) }, children: (inner && inner.children.length ? inner : outer).children };
}

function templateSegments(template, representation, base, periodDuration, timing) {
  const attributes = template.attributes;
  const values = { RepresentationID: representation.id, Bandwidth: representation.bandwidth };
  const segments = [];
  if (attributes.initialization) segments.push({ url: resolve(fillTemplate(attributes.initialization, values), base), init: true });
  const timescale = Number(attributes.timescale) || 1;
  let number = attributes.startNumber !== undefined ? Number(attributes.startNumber) : 1;
  const timeline = childNamed(template, 'SegmentTimeline');
  if (timeline) {
    let time = 0;
    const entries = childrenNamed(timeline, 'S');
    entries.forEach((entry, index) => {
      if (entry.attributes.t !== undefined) time = Number(entry.attributes.t);
      const length = Number(entry.attributes.d) || 0;
      let repeat = Number(entry.attributes.r) || 0;
      if (repeat < 0) {
        const nextStart = entries[index + 1] && entries[index + 1].attributes.t !== undefined ? Number(entries[index + 1].attributes.t) : periodDuration * timescale;
        repeat = length > 0 ? Math.max(0, Math.ceil((nextStart - time) / length) - 1) : 0;
      }
      for (let i = 0; i <= repeat && segments.length < 100000; i++) {
        segments.push({ url: resolve(fillTemplate(attributes.media, { ...values, Number: number, Time: time }), base), duration: length / timescale, number: number++, time });
        time += length;
      }
    });
  } else if (attributes.media && Number(attributes.duration) > 0) {
    const length = Number(attributes.duration) / timescale;
    let first = 0, count = Math.min(100000, Math.ceil(periodDuration / length));
    if (timing && timing.live && timing.availabilityStart) {
      // The parts out by now: the newest one ended before `now`; the oldest still within the time shift buffer.
      const elapsed = (timing.now - timing.availabilityStart) / 1000 - (timing.periodStart || 0);
      const out = Math.max(0, Math.floor(elapsed / length));
      const kept = timing.timeShiftBufferDepth > 0 ? Math.max(1, Math.floor(timing.timeShiftBufferDepth / length)) : Math.max(1, Math.ceil(30 / length));
      first = Math.max(0, out - kept);
      count = out - first;
    }
    for (let i = first; i < first + count; i++) {
      const time = (number + i) * Number(attributes.duration);
      segments.push({ url: resolve(fillTemplate(attributes.media, { ...values, Number: number + i, Time: time }), base), duration: length, number: number + i, time });
    }
  }
  return segments;
}

function listSegments(list, base) {
  const segments = [];
  const initialization = childNamed(list, 'Initialization');
  if (initialization) {
    const range = rangeOf(initialization.attributes.range);
    segments.push({ url: resolve(initialization.attributes.sourceURL || '', base), init: true, ...(range ? { range } : {}) });
  }
  for (const entry of childrenNamed(list, 'SegmentURL')) {
    const range = rangeOf(entry.attributes.mediaRange);
    segments.push({ url: resolve(entry.attributes.media || '', base), ...(range ? { range } : {}) });
  }
  return segments;
}

/** About how many bytes a stream of this bit rate is over this many seconds. */
export const estimatedSize = (bandwidth, seconds) => (bandwidth > 0 && seconds > 0 ? Math.round((bandwidth * seconds) / 8) : 0);
