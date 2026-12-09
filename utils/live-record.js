// Recording a live stream (an HLS playlist without #EXT-X-ENDLIST, a dynamic DASH manifest): its playlist read again as
// often as it says it changes (its target duration, its minimumUpdatePeriod), each new part fetched once and in order
// (by its media sequence number, by its DASH $Number$ / $Time$), and handed on to be written as it comes. It starts at the
// newest part ("from now") or at the oldest one the stream still lists ("from the start of the rewind window": the DVR
// window, a DASH timeShiftBufferDepth); it stops when asked, after a time, past a size or when the stream ends. A part
// after a discontinuity (its timestamps start afresh) or a playlist that started over is marked so; a part that fails is
// asked again after a growing wait, then skipped and noted as a gap. AES-128 parts (standard HLS encryption, not DRM) are
// decrypted with WebCrypto. No chrome.* here: utils/record-host.js runs it (`fetch`, `sleep`, `now` are passed in).
import { parseM3u8, parseMpd, segmentIv } from './streams.js';
import { aesKey, decryptSegment } from './downloader.js';

const MIN_POLL_SECONDS = 1;
const MAX_POLL_SECONDS = 30;
const MAX_WAIT_MILLISECONDS = 8000;
const SEEN_MAX = 500;
const PLAYLIST_FAILURES_MAX = 6; // (the playlist itself failing this many times in a row: the stream is gone)

/**
 * How long to wait before reading the playlist again (milliseconds): its target duration (HLS) or minimumUpdatePeriod
 * (DASH), half of it when the last read brought nothing new (as players do), within 1 to 30 seconds.
 */
export function pollDelay({ targetDuration = 0, minimumUpdatePeriod = 0, segmentDuration = 0, fresh = true } = {}) {
  const base = minimumUpdatePeriod || targetDuration || segmentDuration || 4;
  return Math.round(Math.min(MAX_POLL_SECONDS, Math.max(MIN_POLL_SECONDS, fresh ? base : base / 2)) * 1000);
}

/**
 * Why a recording stops now, '' while it goes on: 'manual' (Stop), 'ended' (the stream ended), 'time' (it has run
 * `limits.seconds`), 'size' (it holds `limits.bytes`); 0 or none: no such limit. `elapsed` in milliseconds.
 */
export function stopReason({ elapsed = 0, bytes = 0, limits = {}, stopped = false, ended = false } = {}) {
  if (stopped) return 'manual';
  if (ended) return 'ended';
  if (limits.seconds > 0 && elapsed >= limits.seconds * 1000) return 'time';
  if (limits.bytes > 0 && bytes >= limits.bytes) return 'size';
  return '';
}

/** The parts to start with: the newest one ('now'), or every one the stream still lists ('rewind': its DVR window). */
export function startSegments(segments, start = 'now') {
  const media = segments.filter((segment) => !segment.init);
  return start === 'rewind' ? media : media.slice(-1);
}

/**
 * Which parts of each new read of the playlist are new: { take(segments, { start }) → { fresh, missed } }. A part is known
 * by its place (HLS: its media sequence number; DASH: its time, which a $Number$ template gives too); the first read starts
 * as `start` says. `fresh` parts carry `restart: true` where their timestamps start afresh (after #EXT-X-DISCONTINUITY, or
 * the playlist started over: its numbers went back past all it lists, a new encoder). `missed`: how many parts went out of
 * the playlist before they could be read (it was read too late).
 */
export function createTracker(kind = 'hls') {
  let last = null;
  let lastDiscontinuity = null;
  const seen = new Set();
  const positionOf = (segment) => (kind === 'hls' ? segment.sequence : segment.time ?? segment.number);
  const remember = (segment) => {
    seen.add(segment.url);
    if (seen.size > SEEN_MAX) seen.delete(seen.values().next().value);
  };
  return {
    take(segments, { start = 'now' } = {}) {
      const media = segments.filter((segment) => !segment.init);
      if (!media.length) return { fresh: [], missed: 0 };
      let chosen, reset = false, missed = 0;
      if (last === null) chosen = startSegments(media, start);
      else if (positionOf(media[0]) === undefined) chosen = media.filter((segment) => !seen.has(segment.url)); // (a DASH SegmentList: no numbers)
      else {
        chosen = media.filter((segment) => positionOf(segment) > last);
        const newest = positionOf(media[media.length - 1]);
        if (!chosen.length && newest < last - media.length) {
          const unseen = media.filter((segment) => !seen.has(segment.url));
          chosen = unseen.length ? unseen : media.slice(-1);
          reset = true;
        } else if (chosen.length && kind === 'hls') missed = Math.max(0, chosen[0].sequence - last - 1);
      }
      const fresh = chosen.map((segment, index) => {
        const restart = (reset && index === 0) || (lastDiscontinuity !== null && segment.discontinuity !== undefined && segment.discontinuity !== lastDiscontinuity);
        if (segment.discontinuity !== undefined) lastDiscontinuity = segment.discontinuity;
        remember(segment);
        return restart ? { ...segment, restart: true } : segment;
      });
      if (fresh.length) last = positionOf(fresh[fresh.length - 1]) ?? last ?? 0;
      return { fresh, missed };
    },
  };
}

/**
 * `attempt()` tried again after a failure, waiting 0.5 s, 1 s, 2 s... (at most 8 s) between tries; `retries` more tries.
 * Resolves to what it gives; rejects with the last error.
 */
export async function withRetries(attempt, { retries = 3, sleep, signal } = {}) {
  for (let tries = 0; ; tries++) {
    signal?.throwIfAborted();
    try { return await attempt(); } catch (error) {
      if (signal?.aborted || tries >= retries) throw error;
      await sleep(Math.min(MAX_WAIT_MILLISECONDS, 500 * 2 ** tries));
    }
  }
}

/**
 * One track of a live stream recorded (an HLS media playlist, or one representation of a DASH manifest).
 *   url             the HLS media playlist, or the DASH manifest;
 *   kind            'hls' or 'dash'; representation: { id, kind } of the DASH one to record;
 *   start           'now' or 'rewind';
 *   until()         why to stop ('' to go on: stopReason);
 *   write(bytes, segment)  the part's bytes (its init section first when it has a new one), decrypted;
 *   onSegment(segment, bytes), onGap({ url?, sequence?, missed? }): what was recorded, what was skipped;
 *   fetch, sleep(milliseconds), now() (the clock a DASH template counts by), signal, retries (each part's tries after the first).
 * Resolves to { ended } (the stream itself ended) once `until()` says to stop; rejects with 'protected' (DRM) at once, or
 * when the playlist can't be read several times in a row.
 */
export async function recordTrack({ url, kind = 'hls', representation = null, start = 'now', until, write, onSegment = () => {}, onGap = () => {}, fetch, sleep, now = Date.now, signal, retries = 3 }) {
  const tracker = createTracker(kind);
  const keys = new Map();
  let lastInit = '';
  let playlistFailures = 0;
  let fresh = true;
  const ask = async (address, range = null) => {
    const headers = range ? { Range: `bytes=${range.offset}-${range.offset + range.length - 1}` } : {};
    const response = await fetch(address, { headers, credentials: 'include', cache: 'no-store', signal });
    if (!response.ok) throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status });
    return response;
  };
  const bytesOf = (address, range) => withRetries(async () => new Uint8Array(await (await ask(address, range)).arrayBuffer()), { retries, sleep, signal });
  const keyOf = (address) => {
    if (!keys.has(address)) keys.set(address, bytesOf(address).then(aesKey).catch((error) => { keys.delete(address); throw error; }));
    return keys.get(address);
  };
  const initOf = async (segment) => {
    const init = kind === 'hls' ? segment.map : segment.initSegment;
    if (!init) return;
    const id = `${init.url}@${init.range ? init.range.offset : ''}`;
    if (id === lastInit) return;
    await write(await bytesOf(init.url, init.range), { ...segment, init: true });
    lastInit = id;
  };
  const pause = async (milliseconds) => {
    for (let waited = 0; waited < milliseconds && !until(); waited += 250) await sleep(Math.min(250, milliseconds - waited));
  };
  while (!until()) {
    let read;
    try {
      const text = await withRetries(async () => (await ask(url)).text(), { retries, sleep, signal });
      read = readPlaylist(text, url, kind, representation, now());
      playlistFailures = 0;
    } catch (error) {
      if (signal?.aborted || error.message === 'protected') throw error;
      if (++playlistFailures >= PLAYLIST_FAILURES_MAX) throw error;
      await pause(pollDelay({ fresh: false }));
      continue;
    }
    const { fresh: segments, missed } = tracker.take(read.segments, { start });
    if (missed) onGap({ missed });
    for (const segment of segments) {
      if (until()) break;
      let bytes;
      try {
        await initOf(segment);
        bytes = await bytesOf(segment.url, segment.range);
        if (segment.key && segment.key.method === 'AES-128') bytes = await decryptSegment(bytes, await keyOf(segment.key.url), segmentIv(segment));
      } catch (error) {
        if (signal?.aborted) throw error;
        onGap({ url: segment.url, ...(segment.sequence !== undefined ? { sequence: segment.sequence } : {}) });
        continue;
      }
      await write(bytes, segment);
      onSegment(segment, bytes.length);
    }
    if (!read.live) return { ended: true };
    fresh = segments.length > 0;
    await pause(pollDelay({ ...read.timing, fresh }));
  }
  return { ended: false };
}

/** A read of the playlist: { segments (each DASH one with its init section as `initSegment`), live, timing }. */
export function readPlaylist(text, url, kind, representation = null, now = Date.now()) {
  if (kind === 'hls') {
    const playlist = parseM3u8(text, url);
    if (playlist.type !== 'media') throw new Error('not a media playlist');
    if (playlist.protected) throw Object.assign(new Error('protected'), { drm: playlist.drm });
    const last = playlist.segments[playlist.segments.length - 1];
    return { segments: playlist.segments, live: playlist.live, timing: { targetDuration: playlist.targetDuration, segmentDuration: last ? last.duration : 0 } };
  }
  const manifest = parseMpd(text, url, { now });
  const chosen = manifest.representations.find((entry) => representation && entry.id === representation.id && (!representation.kind || entry.kind === representation.kind))
    || manifest.representations.find((entry) => entry.kind === ((representation && representation.kind) || 'video'));
  if (!chosen) throw new Error('representation gone');
  if (chosen.protected) throw Object.assign(new Error('protected'), { drm: chosen.drm });
  const list = chosen.segments || [];
  const init = list.find((segment) => segment.init);
  const segments = list.filter((segment) => !segment.init).map((segment) => (init ? { ...segment, initSegment: init } : segment));
  const last = segments[segments.length - 1];
  return { segments, live: manifest.live, timing: { minimumUpdatePeriod: manifest.minimumUpdatePeriod, segmentDuration: last ? last.duration : 0 } };
}
