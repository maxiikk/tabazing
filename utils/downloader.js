// The download engine of the download manager page (download.js): what the browser's own downloads can't do.
//   - Several connections at once: the file is read in byte ranges (Range requests) by up to 16 readers, each part
//     taken up again where it stopped after an error or a pause; a server without ranges is read in one go.
//   - A speed limit: every reader takes its bytes from one shared allowance (a token bucket).
//   - Retries with a growing wait (0.5 s, 1 s, 2 s... up to 8 s) for every request.
//   - HLS and DASH streams: the parts fetched several at a time and joined in order, the init section (#EXT-X-MAP, DASH's
//     Initialization) put before them, AES-128 parts decrypted (WebCrypto). (A live stream is recorded by utils/live-record.js.)
// Everything is kept in memory and given back as one Blob, which the page saves through the downloads API.
// No chrome.* here: `fetch` is passed in (the tests give a fake one).

import { parseM3u8, parseMpd, isM3u8, isMpd, segmentIv } from './streams.js';
import { readStreamTracks, containerFor } from './stream-tracks.js';

export const CANCELLED = 'cancelled';
const FIRST_PART_BYTES = 1024 * 1024;
const MIN_PART_BYTES = 512 * 1024;
const MAX_PART_BYTES = 16 * 1024 * 1024;
const MAX_WAIT_MILLISECONDS = 8000;
const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

/** A shared speed limit: take(n) waits as long as n bytes need at `bytesPerSecond` (0: no limit). */
export function createLimiter(bytesPerSecond = 0, now = () => Date.now()) {
  let rate = bytesPerSecond > 0 ? bytesPerSecond : 0;
  let allowance = rate, last = now();
  return {
    get rate() { return rate; },
    set(newRate) { rate = newRate > 0 ? newRate : 0; allowance = Math.min(allowance, rate); last = now(); },
    async take(count) {
      if (!rate) return;
      const time = now();
      allowance = Math.min(rate, allowance + ((time - last) / 1000) * rate);
      last = time;
      allowance -= count;
      if (allowance < 0) await sleep((-allowance / rate) * 1000);
    },
  };
}

/**
 * One download: transfer.file(url) gives a Blob, transfer.segments(list) the stream's parts' bytes in order.
 * pause() / resume() / cancel(). `onProgress({ loaded, total, done, count })`.
 * `maxPart`: the largest byte range asked at once (YouTube's servers slow down larger ones to the video's own speed).
 */
export class Transfer {
  constructor({ fetch: fetchImplementation, connections = 4, retries = 3, limiter = createLimiter(0), onProgress = () => {}, mime = '', maxPart = MAX_PART_BYTES }) {
    this.fetchImplementation = fetchImplementation;
    this.connections = Math.max(1, Math.min(16, Math.round(connections) || 1));
    this.retries = Math.max(0, Math.min(20, Math.round(retries)));
    this.limiter = limiter;
    this.onProgress = onProgress;
    this.mime = mime;
    this.maxPart = Math.max(MIN_PART_BYTES, Math.min(MAX_PART_BYTES, maxPart));
    this.loaded = 0;
    this.total = 0;
    this.done = 0;
    this.count = 0;
    this.paused = false;
    this.cancelled = false;
    this.resumable = true;
    this.controller = new AbortController();
    this.resumed = null;
    this.keys = new Map();
  }

  pause() {
    if (this.paused || this.cancelled) return;
    this.paused = true;
    let resolve;
    this.resumed = new Promise((done) => { resolve = done; });
    this.resumed.resolve = resolve;
    this.controller.abort();
  }

  resume() {
    if (!this.paused) return;
    this.paused = false;
    this.controller = new AbortController();
    if (this.resumed) this.resumed.resolve();
    this.resumed = null;
  }

  cancel() {
    this.cancelled = true;
    this.controller.abort();
    if (this.resumed) this.resumed.resolve();
  }

  report() { this.onProgress({ loaded: this.loaded, total: this.total, done: this.done, count: this.count }); }

  async waitWhilePaused() {
    while (this.paused && !this.cancelled) await this.resumed;
    if (this.cancelled) throw new Error(CANCELLED);
  }

  /**
   * A request, tried again after errors (a pause isn't one: it waits, then asks again). `range`: { start, end } or a function
   * giving it at each try (a part taken up where it stopped). `run(response)` reads the answer.
   */
  async request(url, { range = null, credentials = 'include' } = {}, run) {
    let attempt = 0;
    for (;;) {
      await this.waitWhilePaused();
      try {
        const bytes = typeof range === 'function' ? range() : range;
        const headers = bytes ? { Range: `bytes=${bytes.start}-${bytes.end === undefined ? '' : bytes.end}` } : {};
        const response = await this.fetchImplementation(url, { headers, credentials, signal: this.controller.signal, cache: 'no-store' });
        if (!response.ok) throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status });
        return await run(response);
      } catch (error) {
        if (this.cancelled) throw new Error(CANCELLED);
        if (this.paused || (error && error.again)) continue;
        if (error && (error.status === 416 || error.notMedia)) throw error;
        if (attempt++ >= this.retries) throw error;
        await sleep(Math.min(MAX_WAIT_MILLISECONDS, 500 * 2 ** (attempt - 1)));
      }
    }
  }

  /** A response's body, read under the speed limit, into `parts`. */
  async readBody(response, parts, onBytes = () => {}) {
    if (!response.body || typeof response.body.getReader !== 'function') {
      const bytes = new Uint8Array(await response.arrayBuffer());
      await this.limiter.take(bytes.length);
      parts.push(bytes);
      onBytes(bytes.length);
      this.loaded += bytes.length;
      this.report();
      return;
    }
    const reader = response.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        await this.limiter.take(value.length);
        parts.push(value);
        onBytes(value.length);
        this.loaded += value.length;
        this.report();
        if (this.paused || this.cancelled) throw new Error('paused');
      }
    } finally {
      try { reader.releaseLock(); } catch {}
    }
  }

  /** A file, in byte ranges by several readers when the server allows ranges, else in one go. */
  async file(url) {
    const first = { start: 0, end: FIRST_PART_BYTES - 1, parts: [], received: 0 };
    let ranged = null; // whether the server answers ranges: known at its first answer
    let whole = null;  // without ranges: the one answer that is the whole file (started over after a break)
    const rangeOf = (part) => () => (ranged === false ? null : { start: part.start + part.received, end: part.end });
    try {
      await this.request(url, { range: rangeOf(first) }, async (response) => {
        if (ranged === null) {
          // (an expired or refused link often answers 200 with a web page: never saved as the file)
          if (/^text\/html\b/i.test(response.headers.get('content-type') || '')) throw Object.assign(new Error('not media'), { notMedia: true });
          const total = Number((/\/(\d+)\s*$/.exec(response.headers.get('content-range') || '') || [])[1]);
          ranged = response.status === 206 && total > 0;
          if (ranged) { this.total = total; first.end = Math.min(first.end, total - 1); }
          else {
            this.resumable = false;
            if (response.status === 206) throw Object.assign(new Error('no total size'), { again: true }); // ask for all of it
            this.total = Number(response.headers.get('content-length')) || 0;
          }
        }
        if (ranged) return this.readPart(first, response);
        if (response.status === 206) throw new Error('the server answered a part');
        if (whole) this.loaded -= whole.received;
        whole = { parts: [], received: 0 };
        await this.readBody(response, whole.parts, (count) => { whole.received += count; });
      });
    } catch (error) {
      if (error && error.status === 416) return new Blob([], { type: this.mime }); // (an empty file)
      throw error;
    }
    if (whole) return new Blob(whole.parts, { type: this.mime });
    const size = Math.min(this.maxPart, Math.max(MIN_PART_BYTES, Math.ceil((this.total - first.end - 1) / (this.connections * 4))));
    const parts = [first];
    for (let start = first.end + 1; start < this.total; start += size) parts.push({ start, end: Math.min(this.total, start + size) - 1, parts: [], received: 0 });
    let next = 1;
    const reader = async () => {
      while (next < parts.length) {
        const part = parts[next++];
        await this.request(url, { range: rangeOf(part) }, (response) => this.readPart(part, response));
      }
    };
    await Promise.all(Array.from({ length: Math.min(this.connections, parts.length - 1) }, reader));
    return new Blob(parts.flatMap((part) => part.parts), { type: this.mime });
  }

  /** One byte range's answer read into its part (an answer to more than the range asked for is cut). */
  async readPart(part, response) {
    if (response.status !== 206) throw new Error('the server stopped answering in parts');
    const wanted = part.end - part.start + 1;
    const parts = [];
    try {
      await this.readBody(response, parts, (count) => { part.received += count; });
    } finally {
      part.parts.push(...parts);
      if (part.received > wanted) {
        let extra = part.received - wanted;
        while (extra > 0 && part.parts.length) {
          const last = part.parts[part.parts.length - 1];
          if (last.length <= extra) { part.parts.pop(); extra -= last.length; } else { part.parts[part.parts.length - 1] = last.subarray(0, last.length - extra); extra = 0; }
        }
        this.loaded -= part.received - wanted;
        part.received = wanted;
      }
    }
  }

  /** A stream's parts ({ url, range?, key?, map? }), several at a time, joined in order (init sections before their parts). */
  async segments(list, { skipFailed = false } = {}) {
    this.count += list.length;
    this.report();
    const results = new Array(list.length);
    let next = 0;
    const reader = async () => {
      while (next < list.length) {
        const index = next++;
        try { results[index] = await this.segment(list[index]); }
        catch (error) { if (!skipFailed || this.cancelled) throw error; results[index] = []; }
        this.done++;
        this.report();
      }
    };
    await Promise.all(Array.from({ length: Math.min(this.connections, list.length) }, reader));
    const out = [];
    let lastMap = '';
    for (let i = 0; i < list.length; i++) {
      const map = list[i].map;
      const mapKey = map ? `${map.url}@${map.range ? map.range.offset : ''}` : '';
      if (map && mapKey !== lastMap) out.push(...(await this.segment(map)));
      lastMap = mapKey;
      out.push(...results[i]);
    }
    return out;
  }

  /** One part's bytes (decrypted when it is AES-128). */
  async segment(segment) {
    const range = segment.range ? { start: segment.range.offset, end: segment.range.offset + segment.range.length - 1 } : null;
    const parts = [];
    let received = 0;
    await this.request(segment.url, { range }, async (response) => {
      this.loaded -= received; // (a try that broke off: its bytes are read again)
      received = 0;
      parts.length = 0;
      await this.readBody(response, parts, (count) => { received += count; });
    });
    if (!segment.key || segment.key.method !== 'AES-128') return parts;
    const key = await this.aesKey(segment.key.url);
    return [await decryptSegment(joinBytes(parts), key, segmentIv(segment))];
  }

  aesKey(url) {
    if (!this.keys.has(url)) {
      this.keys.set(url, this.request(url, {}, (response) => response.arrayBuffer()).then(aesKey));
    }
    return this.keys.get(url);
  }
}

/** Byte arrays as one. */
export function joinBytes(parts) {
  const data = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) { data.set(part, offset); offset += part.length; }
  return data;
}
/** An HLS AES-128 key (its 16 bytes) as WebCrypto's AES-CBC key. */
export const aesKey = (bytes) => crypto.subtle.importKey('raw', bytes, { name: 'AES-CBC' }, false, ['decrypt']);
/** An AES-128 HLS part decrypted (AES-CBC, PKCS#7 padding: standard HLS encryption, not DRM). */
export async function decryptSegment(data, key, iv) {
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-CBC', iv }, key, data));
}

const EXTENSION_BY_MIME = { 'video/mp4': 'mp4', 'video/webm': 'webm', 'audio/mp4': 'm4a', 'audio/webm': 'weba', 'text/vtt': 'vtt', 'application/mp4': 'mp4' };

/** The variant nearest the one asked for ({ height, bandwidth }; none: the best). */
export function pickVariant(variants, wanted) {
  if (!variants.length) return null;
  if (!wanted || (!wanted.height && !wanted.bandwidth)) return variants[0];
  return variants.reduce((best, variant) => {
    const distance = (entry) => Math.abs((entry.height || 0) - (wanted.height || 0)) * 1e7 + Math.abs((entry.bandwidth || 0) - (wanted.bandwidth || 0));
    return distance(variant) < distance(best) ? variant : best;
  });
}

/**
 * What to fetch for a stream: its tracks [{ role: 'video' | 'audio', type: 'segments' | 'file', segments?, url, extension, mime }]
 * (a separate audio track is a file of its own: nothing here joins tracks). `variant`: the quality asked for; `audio`: whether
 * to fetch a separate audio track. Throws 'protected' for DRM, 'live' for a live stream (recorded instead: utils/recordings.js).
 */
export async function planStream(url, { fetch: fetchImplementation, variant = null, audio = true }) {
  const read = async (address) => {
    const response = await fetchImplementation(address, { credentials: 'include', cache: 'no-store' });
    if (!response.ok) throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status });
    return response.text();
  };
  const text = await read(url);
  if (isM3u8(text)) {
    let playlist = parseM3u8(text, url);
    let playlistUrl = url;
    const tracks = [];
    let audioTrack = null;
    if (playlist.type === 'master') {
      const chosen = pickVariant(playlist.variants, variant);
      if (!chosen) throw new Error('empty playlist');
      const group = playlist.audios.filter((track) => track.group === chosen.audio);
      audioTrack = group.find((track) => track.default) || group[0] || null;
      playlistUrl = chosen.url;
      playlist = parseM3u8(await read(playlistUrl), playlistUrl);
    }
    tracks.push(hlsTrack('video', playlist, playlistUrl));
    if (audio && audioTrack && audioTrack.url !== playlistUrl) {
      tracks.push(hlsTrack('audio', parseM3u8(await read(audioTrack.url), audioTrack.url), audioTrack.url));
    }
    return tracks;
  }
  if (isMpd(text)) {
    const manifest = parseMpd(text, url);
    if (manifest.protected) throw new Error('protected');
    if (manifest.live) throw new Error('live');
    const videos = manifest.representations.filter((representation) => representation.kind === 'video');
    const audios = manifest.representations.filter((representation) => representation.kind === 'audio').sort((a, b) => b.bandwidth - a.bandwidth);
    const tracks = [];
    const chosen = pickVariant(videos, variant);
    if (chosen) tracks.push(dashTrack('video', chosen));
    if (audios.length && (audio || !chosen)) tracks.push(dashTrack('audio', audios[0]));
    if (!tracks.length) throw new Error('empty manifest');
    return tracks;
  }
  throw new Error('not a stream');
}

function hlsTrack(role, playlist, playlistUrl) {
  if (playlist.protected) throw new Error('protected');
  const extension = playlist.fmp4 ? (role === 'audio' ? 'm4a' : 'mp4') : role === 'audio' && /\.aac(\?|$)/i.test((playlist.segments[0] || {}).url || '') ? 'aac' : 'ts';
  const mime = extension === 'ts' ? 'video/mp2t' : role === 'audio' ? 'audio/mp4' : 'video/mp4';
  if (playlist.live) throw new Error('live');
  return { role, type: 'segments', segments: playlist.segments, url: playlistUrl, extension, mime };
}

function dashTrack(role, representation) {
  const extension = EXTENSION_BY_MIME[representation.mime] || (role === 'audio' ? 'm4a' : 'mp4');
  const mime = representation.mime || (role === 'audio' ? 'audio/mp4' : 'video/mp4');
  if (representation.segments) return { role, type: 'segments', segments: representation.segments, url: representation.segments[0] ? representation.segments[0].url : '', extension, mime };
  return { role, type: 'file', url: representation.url, extension, mime };
}

/**
 * What to fetch for the tracks chosen in the picker ({ video, audios: [ids], subtitles: [ids] }: utils/stream-tracks.js):
 * { tracks: [planStream's, with language, name, default; subtitles { role: 'subtitle', type: 'text', track }], container
 * ('mkv' | 'mp4', `container` asked for, else what the codecs allow) }. Throws 'protected' when a chosen one is, 'live'.
 */
export async function planChosen(url, choice, { fetch: fetchImplementation, container = 'auto' }) {
  const model = await readStreamTracks(url, { fetch: fetchImplementation });
  if (model.live) throw new Error('live');
  const video = model.videos.find((entry) => entry.id === choice.video) || null;
  const audios = model.audios.filter((entry) => choice.audios.includes(entry.id));
  const subtitles = model.subtitles.filter((entry) => choice.subtitles.includes(entry.id));
  if ([video, ...audios, ...subtitles].some((entry) => entry && entry.protected)) throw new Error('protected');
  const read = async (address) => {
    const response = await fetchImplementation(address, { credentials: 'include', cache: 'no-store' });
    if (!response.ok) throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status });
    return response.text();
  };
  const about = (entry, isDefault) => ({ language: entry.language || '', name: entry.name || '', default: isDefault });
  const tracks = [];
  if (model.format === 'hls') {
    if (video) tracks.push({ ...hlsTrack('video', parseM3u8(await read(video.url), video.url), video.url), ...about(video, true) });
    for (const [index, audio] of audios.filter((entry) => !video || entry.url !== video.url).entries()) {
      tracks.push({ ...hlsTrack('audio', parseM3u8(await read(audio.url), audio.url), audio.url), ...about(audio, index === 0) });
    }
  } else {
    const manifest = parseMpd(await read(url), url);
    const entryOf = (kind, prefix, id) => manifest.representations.filter((entry) => entry.kind === kind).find((entry, index) => (entry.id || `${prefix}${index}`) === id);
    const chosenVideo = video && entryOf('video', 'v', video.id);
    if (chosenVideo) tracks.push({ ...dashTrack('video', chosenVideo), ...about(video, true) });
    for (const [index, audio] of audios.entries()) {
      const entry = entryOf('audio', 'a', audio.id);
      if (entry) tracks.push({ ...dashTrack('audio', entry), ...about(audio, index === 0) });
    }
  }
  for (const subtitle of subtitles) tracks.push({ role: 'subtitle', type: 'text', track: subtitle, url: subtitle.url, ...about(subtitle, false) });
  if (!tracks.some((track) => track.role !== 'subtitle')) throw new Error('empty manifest');
  return { tracks, container: containerFor(model, choice, container), format: model.format };
}
