// Turbo mode's engine: a file read over several connections at once, each asking the server for its own part of it (a Range
// request) and writing what comes at that part's place in a file made at its full size up front (utils/turbo-file.js).
//   - Adaptive: it starts with a few connections and adds more while the speed keeps growing with them, up to the most allowed.
//   - Work stealing: a connection that has finished its part takes half of what the slowest one has left.
//   - Every part is asked only of the same file (If-Range with its ETag, else its date): a server that has changed it answers
//     the whole file instead, and the download starts over (error.changed).
//   - A part that breaks is asked again from where it stopped, after a wait that grows (utils/download-boost.js backoffDelay).
//   - onSave(segments) every couple of seconds: kept (utils/turbo.js), they let the download go on after the browser restarts.
// No chrome.*, no DOM: `fetch`, the file, the clock are passed in (the tests give fakes).
import { planSegments, cleanSegments, stealSegment, bytesLeft, bytesDone, allDone, nextConnectionCount, backoffDelay, TURBO_MIN_SEGMENT, TURBO_START_CONNECTIONS } from './download-boost.js';
import { createLimiter } from './downloader.js';

const SAVE_MILLISECONDS = 2000;
const MEASURE_MILLISECONDS = 1500;
const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

export class TurboStopped extends Error { constructor() { super('stopped'); this.stopped = true; } }

/**
 * Downloads `job` ({ url, size, etag, lastModified, segments? }) into `file` ({ write(at, bytes) -> promise, flush() }).
 * Resolves to the parts (all read) once the file is complete; rejects with TurboStopped when `signal` aborts, with
 * error.changed when the server's file changed, else with the last error after `retries` tries of a part.
 */
export async function runTurbo(job, {
  fetch: fetchImplementation, file, signal, limiter = createLimiter(0), connections = TURBO_START_CONNECTIONS, maxConnections = 8,
  minSegment = TURBO_MIN_SEGMENT, retries = 6, credentials = 'include', onProgress = () => {}, onSave = () => {}, sleep = wait, now = () => Date.now(),
}) {
  const size = job.size;
  const segments = cleanSegments(job.segments, size) || planSegments(size, Math.min(connections, maxConnections), minSegment);
  const validator = job.etag || job.lastModified || '';
  const busy = new Set();
  let running = 0, failure = null, settled = false, count = Math.min(connections, maxConnections);
  let lastSave = now(), lastMeasure = now(), measuredBytes = bytesDone(segments), previousSpeed = 0, speed = 0;
  const stop = () => { if (signal && signal.aborted) throw new TurboStopped(); if (failure) throw failure; };
  const report = (force = false) => {
    const time = now();
    if (time - lastMeasure >= MEASURE_MILLISECONDS || force) {
      const done = bytesDone(segments);
      speed = time > lastMeasure ? ((done - measuredBytes) * 1000) / (time - lastMeasure) : speed;
      measuredBytes = done;
      lastMeasure = time;
      if (!settled && !force) grow();
      onProgress({ done, size, speed, connections: running, segments: segments.map(({ start, end, position }) => ({ start, end, position })) });
    }
    if (time - lastSave >= SAVE_MILLISECONDS || force) {
      lastSave = time;
      onSave(segments.map(({ start, end, position }) => ({ start, end, position })));
    }
  };
  // One part, read from where it is to its end (which may move back as another connection takes half of it).
  const readSegment = async (segment) => {
    let attempt = 0;
    while (bytesLeft(segment) > 0) {
      stop();
      const controller = new AbortController();
      const abort = () => controller.abort();
      if (signal) signal.addEventListener('abort', abort, { once: true });
      try {
        const headers = { Range: `bytes=${segment.position}-${segment.end - 1}` };
        if (validator) headers['If-Range'] = validator;
        const response = await fetchImplementation(job.url, { headers, credentials, signal: controller.signal, cache: 'no-store', referrer: job.referrer || undefined });
        if (response.status === 200) throw Object.assign(new Error('the file changed'), { changed: true });
        if (response.status !== 206) throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status });
        const range = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec((response.headers.get('content-range') || '').trim());
        if (!range || Number(range[1]) !== segment.position || (range[3] !== '*' && Number(range[3]) !== size)) throw Object.assign(new Error('an unexpected part'), { changed: range && range[3] !== '*' && Number(range[3]) !== size });
        const reader = response.body.getReader();
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            stop();
            const room = segment.end - segment.position;
            const bytes = value.length > room ? value.subarray(0, room) : value;
            if (bytes.length) {
              const length = bytes.length;
              await limiter.take(length);
              await file.write(segment.position, bytes);
              segment.position += length;
              attempt = 0;
              report();
            }
            if (segment.position >= segment.end) { controller.abort(); break; }
          }
        } finally {
          try { reader.releaseLock(); } catch {}
        }
        if (bytesLeft(segment) > 0) throw new Error('the connection ended early');
      } catch (error) {
        if (signal && signal.aborted) throw new TurboStopped();
        if (failure) throw failure;
        if (error && (error.changed || error.status === 404 || error.status === 410 || error.status === 403 || error.status === 401)) throw error;
        if (++attempt > retries) throw error;
        await sleep(backoffDelay(attempt, { base: 500, max: 15000 }));
      } finally {
        if (signal) signal.removeEventListener('abort', abort);
      }
    }
  };
  // A connection: takes a part nobody reads, else half of the busiest one's, until there is none.
  const connection = async () => {
    running++;
    try {
      for (;;) {
        stop();
        let segment = segments.find((candidate) => !busy.has(candidate) && bytesLeft(candidate) > 0);
        if (!segment) segment = (stealSegment(segments, busy, minSegment) || {}).segment;
        if (!segment) return;
        busy.add(segment);
        try { await readSegment(segment); } finally { busy.delete(segment); }
      }
    } catch (error) {
      failure ||= error;
    } finally {
      running--;
    }
  };
  const all = [];
  const grow = () => {
    const next = nextConnectionCount({ current: count, max: maxConnections, speed, previousSpeed });
    previousSpeed = speed;
    settled = next.settled;
    for (; count < next.count; count++) all.push(connection());
  };
  for (let i = 0; i < count; i++) all.push(connection());
  // (connections added while these run join `all`: wait until none is left)
  for (let seen = 0; seen < all.length;) { const length = all.length; await Promise.all(all.slice(seen)); seen = length; }
  if (signal && signal.aborted) throw new TurboStopped();
  if (failure) throw failure;
  if (!allDone(segments)) throw new Error('parts are missing');
  await file.flush();
  report(true);
  return segments;
}
