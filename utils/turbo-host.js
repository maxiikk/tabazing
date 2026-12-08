// The page that runs turbo downloads: Chrome's offscreen document (offscreen.js; its service worker can be stopped at any
// moment and has no workers), Firefox's background page itself. utils/turbo.js, in the background, asks it to start, pause
// and cancel them; it tells back (`report`) how they go: { id, kind: 'probed' | 'progress' | 'save' | 'done' | 'stopped' |
// 'failed' | 'fallback', ... }. 'fallback': turbo can't help this one (the server sends no parts, the file is small, its size
// unknown, there isn't room for it, the browser can't write the file in place): the background downloads it the usual way.
import { readProbe, sameFile } from './download-boost.js';
import { runTurbo, TurboStopped } from './turbo-engine.js';
import { createLimiter } from './downloader.js';
import { openTurboFile, readTurboFile, removeTurboFile, canTurbo } from './turbo-file.js';

const fileName = (id) => `turbo-${id}`;

/** What the server says about the file, from an answer to its first byte. */
export async function probeFile(url, fetchImplementation, referrer = '') {
  const response = await fetchImplementation(url, { headers: { Range: 'bytes=0-0' }, credentials: 'include', cache: 'no-store', referrer: referrer || undefined });
  try { await response.body?.cancel(); } catch {}
  if (!response.ok) throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status });
  return readProbe(response.status, response.headers);
}

export function createTurboHost({ report, fetch: fetchImplementation = (...parts) => globalThis.fetch(...parts) }) {
  const jobs = new Map(); // id -> { controller, reason, limiter }
  const urls = new Map(); // id -> the finished file's blob: address

  async function start(job, settings = {}) {
    if (jobs.has(job.id)) return;
    const controller = new AbortController();
    const limiter = createLimiter(settings.speedLimit || 0);
    const running = { controller, reason: '', limiter };
    jobs.set(job.id, running);
    let file = null;
    try {
      const probe = await probeFile(job.url, fetchImplementation, job.referrer);
      const fresh = !job.size || !sameFile(job, probe);
      if (!probe.ranges) return report({ id: job.id, kind: 'fallback', reason: 'ranges' });
      if (probe.size < (settings.minSize || 0)) return report({ id: job.id, kind: 'fallback', reason: 'small' });
      if (!canTurbo()) return report({ id: job.id, kind: 'fallback', reason: 'browser' });
      const estimate = await navigator.storage.estimate().catch(() => null);
      if (estimate && estimate.quota && estimate.quota - (estimate.usage || 0) < probe.size * (fresh ? 1.05 : 0.05)) return report({ id: job.id, kind: 'fallback', reason: 'space' });
      if (fresh) await removeTurboFile(fileName(job.id));
      report({ id: job.id, kind: 'probed', size: probe.size, etag: probe.etag, lastModified: probe.lastModified, name: probe.name, mime: probe.mime, fresh });
      try { file = await openTurboFile(fileName(job.id), probe.size); }
      catch { return report({ id: job.id, kind: 'fallback', reason: 'browser' }); }
      await runTurbo({ ...job, size: probe.size, etag: probe.etag, lastModified: probe.lastModified, segments: fresh ? null : job.segments }, {
        fetch: fetchImplementation, file, signal: controller.signal, limiter, connections: settings.connections, maxConnections: settings.maxConnections,
        retries: settings.retries, onProgress: (progress) => report({ id: job.id, kind: 'progress', ...progress }), onSave: (segments) => report({ id: job.id, kind: 'save', segments }),
      });
      const blob = await readTurboFile(fileName(job.id));
      file = null;
      // (typed as the server said: a blob without a type is text/plain to the browser, which then gives the name a .txt)
      const url = URL.createObjectURL(new Blob([blob], { type: probe.mime || 'application/octet-stream' }));
      urls.set(job.id, url);
      report({ id: job.id, kind: 'done', url, size: blob.size });
    } catch (error) {
      if (file) await file.close().catch(() => {});
      if (error instanceof TurboStopped || controller.signal.aborted) {
        if (running.reason === 'cancel') await removeTurboFile(fileName(job.id));
        report({ id: job.id, kind: 'stopped', reason: running.reason || 'pause' });
      } else {
        if (error && error.changed) await removeTurboFile(fileName(job.id));
        report({ id: job.id, kind: 'failed', error: String((error && error.message) || error).slice(0, 200), changed: !!(error && error.changed), status: (error && error.status) || 0 });
      }
    } finally {
      jobs.delete(job.id);
    }
  }
  return {
    start,
    /** Pauses (the file kept, to go on later) or cancels (the file deleted) one. */
    stop(id, reason = 'pause') {
      const running = jobs.get(id);
      if (!running) { if (reason === 'cancel') removeTurboFile(fileName(id)); return false; }
      running.reason = reason;
      running.controller.abort();
      return true;
    },
    /** A finished one handed to the downloads, or one forgotten: its address and its file go. */
    release(id) {
      if (urls.has(id)) { URL.revokeObjectURL(urls.get(id)); urls.delete(id); }
      return removeTurboFile(fileName(id));
    },
    /** A new speed limit for those running (bytes a second, 0: none). */
    limit(bytesPerSecond) { for (const running of jobs.values()) running.limiter.set(bytesPerSecond); },
    /** The ids of those running, and of those finished whose file waits to be saved. */
    list: () => ({ running: [...jobs.keys()], finished: [...urls.keys()] }),
  };
}
