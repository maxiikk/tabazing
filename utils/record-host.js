// The page that records live streams (utils/live-record.js): Chrome's offscreen document (offscreen.js), Firefox's
// background page itself, the same place as turbo downloads, so a recording goes on with the switcher closed. The
// background (utils/recordings.js) asks it to start and stop them; it tells back (`report`) how they go: { id, kind:
// 'started' | 'progress' | 'finishing' | 'done' | 'failed' | 'stopped', ... }.
//
// Each track of the stream (its picture, a separate sound track) is recorded on its own and written to a file of the
// extension's private storage as its parts come (utils/turbo-file.js: the memory used stays flat for hours); a part after a
// discontinuity starts a new piece of the file (its clock starts again). Stopped, the pieces are put together: MPEG-TS
// and fMP4 copied into one MP4 (Mediabunny, utils/mux-tracks.js), else kept as they came (.ts, or fMP4 joined to its init
// section), and handed to the downloads as a blob: address.
import { recordTrack, stopReason } from './live-record.js';
import { muxTracks } from './mux-tracks.js';
import { openTurboFile, readTurboFile, removeTurboFile, canTurbo } from './turbo-file.js';

const PREFIX = 'record-';
const REPORT_MILLISECONDS = 1000;
const fileName = (id, track, piece) => `${PREFIX}${id}-${track}-${piece}`;
const outputName = (id) => `${PREFIX}${id}-out`;

/** What a recorded track's bytes are: 'ts' (MPEG-TS), 'aac' (packed audio: ADTS, maybe after an ID3 tag) or 'mp4' (fMP4). */
export function containerOf(bytes) {
  if (!bytes || !bytes.length) return '';
  if (bytes[0] === 0x47 && (bytes.length < 189 || bytes[188] === 0x47)) return 'ts';
  if ((bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) || (bytes[0] === 0xff && (bytes[1] & 0xf0) === 0xf0)) return 'aac';
  return 'mp4';
}
const MIME = { ts: 'video/mp2t', aac: 'audio/aac', mp4: 'video/mp4', mkv: 'video/x-matroska' };

/**
 * One track's file, written as its parts come, in pieces (a new one after a discontinuity, its init section first again):
 * in the private storage when the browser lets a worker write there, else in memory (as Blobs, which the browser may
 * keep on disk).
 */
function trackStore(id, track, useFiles) {
  const pieces = []; // { name, file, size, parts (in memory) }
  let init = null; // the last init section (fMP4), for a new piece
  let container = '';
  const open = async () => {
    const piece = { name: fileName(id, track, pieces.length), file: null, size: 0, parts: [] };
    if (useFiles) { await removeTurboFile(piece.name); piece.file = await openTurboFile(piece.name, 0); }
    pieces.push(piece);
    return piece;
  };
  const append = async (bytes) => {
    const piece = pieces[pieces.length - 1];
    if (piece.file) await piece.file.write(piece.size, bytes);
    else piece.parts.push(new Blob([bytes]));
    piece.size += bytes.length;
  };
  return {
    get container() { return container; },
    get pieces() { return pieces; },
    /** A part's bytes (or its init section's: `segment.init`); `segment.restart`: its clock starts again. */
    async write(bytes, segment) {
      if (!container && !segment.init) container = containerOf(bytes);
      if (segment.init) init = bytes;
      const fresh = !pieces.length || (segment.restart && pieces[pieces.length - 1].size > 0 && segment.url !== pieces[pieces.length - 1].restartUrl);
      if (fresh) {
        const piece = await open();
        piece.restartUrl = segment.url;
        if (init && !segment.init) await append(init);
      }
      await append(bytes);
    },
    /** Each piece as a Blob (its file closed first). */
    async blobs() {
      const list = [];
      for (const piece of pieces) {
        if (!piece.size) continue;
        list.push(piece.file ? await readTurboFile(piece.name) : new Blob(piece.parts));
      }
      return list;
    },
    async remove() {
      for (const piece of pieces) {
        if (piece.file) { await piece.file.close().catch(() => {}); await removeTurboFile(piece.name); }
        piece.parts = [];
      }
    },
  };
}

/**
 * The host: { start(job), stop(id, reason), release(id), list() }.
 *   job  { id, format: 'hls' | 'dash', start: 'now' | 'rewind', limits: { seconds, bytes },
 *          tracks: [{ url, kind: 'video' | 'audio', representation?, language?, name? }] }
 * `fetch`, `sleep`, `now` and `files` (whether to write to the private storage) can be given (the tests).
 */
export function createRecordHost({ report, fetch: fetchImplementation = (...parts) => globalThis.fetch(...parts), sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)), now = Date.now, files = null }) {
  const jobs = new Map(); // id -> { stopped, reason, controller }
  const urls = new Map(); // id -> the finished file's blob: address
  const kept = new Map(); // id -> the track files a finished file is made of (kept as they came)
  const outputs = new Set(); // ids whose finished file is in the private storage
  let swept = false;

  // The files of recordings that were running when the page that ran them closed: nothing will finish them.
  async function sweep() {
    if (swept || !canTurbo()) return;
    swept = true;
    try {
      const root = await navigator.storage.getDirectory();
      for await (const name of root.keys()) if (name.startsWith(PREFIX)) await root.removeEntry(name).catch(() => {});
    } catch {}
  }

  async function start(job) {
    if (jobs.has(job.id) || urls.has(job.id)) return;
    const running = { stopped: false, reason: '', controller: new AbortController(), ended: false };
    jobs.set(job.id, running);
    const useFiles = files ?? canTurbo();
    if (useFiles) await sweep();
    const stores = job.tracks.map((track, index) => trackStore(job.id, index, useFiles));
    const started = now();
    const stats = { bytes: 0, segments: 0, gaps: 0, seconds: 0, discontinuities: 0 };
    let lastReport = 0;
    const progress = (force = false) => {
      if (!force && now() - lastReport < REPORT_MILLISECONDS) return;
      lastReport = now();
      const elapsed = now() - started;
      report({ id: job.id, kind: 'progress', elapsed, bytes: stats.bytes, segments: stats.segments, gaps: stats.gaps, seconds: Math.round(stats.seconds), bitrate: stats.seconds > 0 ? Math.round((stats.bytes * 8) / stats.seconds) : 0 });
    };
    const until = () => {
      const reason = stopReason({ elapsed: now() - started, bytes: stats.bytes, limits: job.limits || {}, stopped: running.stopped, ended: running.ended });
      if (reason && !running.reason) running.reason = reason;
      return reason;
    };
    report({ id: job.id, kind: 'started', at: started });
    let error = null;
    await Promise.all(job.tracks.map((track, index) => recordTrack({
      url: track.url, kind: job.format === 'dash' ? 'dash' : 'hls', representation: track.representation || null, start: job.start, until,
      fetch: fetchImplementation, sleep, now, signal: running.controller.signal,
      write: async (bytes, segment) => {
        await stores[index].write(bytes, segment);
        stats.bytes += bytes.length;
        if (segment.restart && index === 0 && !segment.init) stats.discontinuities++;
      },
      onSegment: (segment) => {
        if (index === 0) { stats.segments++; stats.seconds += segment.duration || 0; }
        progress();
      },
      onGap: (gap) => { stats.gaps += gap.missed || 1; },
    }).then((result) => { if (result.ended) { running.ended = true; running.reason ||= 'ended'; } }, (failure) => {
      error ||= failure;
      running.stopped = true; // (the other tracks stop with it)
    })));
    jobs.delete(job.id);
    if (running.reason === 'cancel' || running.controller.signal.aborted) {
      for (const store of stores) await store.remove();
      report({ id: job.id, kind: 'stopped', reason: 'cancel' });
      return;
    }
    progress(true);
    if (!stats.bytes) {
      for (const store of stores) await store.remove();
      report({ id: job.id, kind: 'failed', error: error ? String(error.message || error).slice(0, 200) : 'empty', drm: (error && error.drm) || [] });
      return;
    }
    report({ id: job.id, kind: 'finishing', reason: error ? 'error' : running.reason || 'manual' });
    try {
      const finished = await finish(job, stores, useFiles);
      const url = URL.createObjectURL(finished.blob);
      urls.set(job.id, url);
      if (!finished.remuxed) kept.set(job.id, stores); // (the file is its pieces: they go once it is saved)
      report({
        id: job.id, kind: 'done', url, size: finished.blob.size, extension: finished.extension, remuxed: finished.remuxed, reason: error ? 'error' : running.reason || 'manual',
        seconds: Math.round(stats.seconds), segments: stats.segments, gaps: stats.gaps, discontinuities: stats.discontinuities,
      });
    } catch (failure) {
      report({ id: job.id, kind: 'failed', error: String((failure && failure.message) || failure).slice(0, 200), drm: [] });
    }
    if (!kept.has(job.id)) for (const store of stores) await store.remove();
  }

  // The pieces put together: one MP4 (MKV when MP4 can't hold a codec), else the first track as it came.
  async function finish(job, stores, useFiles) {
    const pieces = await Promise.all(stores.map((store) => store.blobs()));
    const media = job.tracks.map((track, index) => ({
      data: pieces[index], take: job.tracks.length > 1 ? track.kind : 'all', language: track.language || '', name: track.name || '', default: index <= 1,
    })).filter((entry) => entry.data.length);
    for (const format of ['mp4', 'mkv']) {
      let file = null;
      try {
        if (useFiles) { await removeTurboFile(outputName(job.id)); file = await openTurboFile(outputName(job.id), 0); }
        const result = await muxTracks({ media, format, ...(file ? { write: (position, bytes) => file.write(position, bytes) } : {}) });
        const blob = file ? await readTurboFile(outputName(job.id)) : result.blob;
        if (file) outputs.add(job.id);
        return { blob: new Blob([blob], { type: result.mimeType }), extension: format, remuxed: true };
      } catch (error) {
        if (file) { await file.close().catch(() => {}); await removeTurboFile(outputName(job.id)); }
        if (!(error && error.message === 'codecs')) break;
      }
    }
    const first = stores.findIndex((store, index) => pieces[index].length);
    const container = stores[first].container || 'ts';
    return { blob: new Blob(pieces[first], { type: MIME[container] || 'application/octet-stream' }), extension: container, remuxed: false };
  }

  return {
    start,
    /** Stops one: 'stop' (what was recorded is saved) or 'cancel' (it is thrown away). */
    stop(id, reason = 'stop') {
      const running = jobs.get(id);
      if (!running) return false;
      running.stopped = true;
      if (reason === 'cancel') { running.reason = 'cancel'; running.controller.abort(); }
      else running.reason ||= 'manual';
      return true;
    },
    /** A finished one handed to the downloads: its address and its file go. */
    async release(id) {
      if (urls.has(id)) { URL.revokeObjectURL(urls.get(id)); urls.delete(id); }
      for (const store of kept.get(id) || []) await store.remove();
      kept.delete(id);
      if (outputs.delete(id)) await removeTurboFile(outputName(id));
    },
    list: () => ({ running: [...jobs.keys()], finished: [...urls.keys()] }),
  };
}

/** One of the background's commands to the recordings' page (MESSAGE.RECORD_HOST); what it answers. */
export function recordCommand(host, message) {
  if (message.command === 'start' && message.job) { host.start(message.job); return { ok: true }; }
  if (message.command === 'stop') return { ok: host.stop(message.id, message.reason) };
  if (message.command === 'release') { host.release(message.id); return { ok: true }; }
  if (message.command === 'list') return { ok: true, ...host.list() };
  return { ok: false };
}
