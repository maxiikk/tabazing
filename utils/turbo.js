// Turbo downloads, the background's side (background.js wires it in): it keeps the list of them (KEY.TURBO_JOBS: what the
// download page shows, what lets them go on after the browser restarts), asks the page that runs them (utils/turbo-host.js:
// Chrome's offscreen document, Firefox's background itself) to start, pause and cancel them, follows what it tells, and
// once one's file is complete hands it to the browser's downloads (under the name and in the folder it was to have), its
// copy in the extension's storage deleted once the browser has saved it. One that can't go in turbo (the server sends no
// parts...) is downloaded the usual way. One that broke is tried again after a growing wait; a minute's alarm takes up
// those that stopped (the browser was closed, the page that ran them too).
import { KEY, MESSAGE, TURBO_ALARM } from './constants.js';
import { TURBO_IN_BACKGROUND } from './browser.js';
import { holdOffscreen } from './offscreen.js';
import { downloadNamed, folderedName } from './download-names.js';
import { backoffDelay, TURBO_START_CONNECTIONS } from './download-boost.js';
import { createTurboHost } from './turbo-host.js';
import { downloadName, sanitizePath } from './download-manager.js';

const MEGABYTE = 1000 * 1000; // (as Settings show the sizes and speeds: utils/download-texts.js)
const SAVE_MILLISECONDS = 1000;
const JOBS_MAX = 50;

let hooks = { preferences: async () => ({}), event() {}, fallback: (options) => downloadNamed(options), referer: async () => {} };
let jobs = null; // the list, once read
let saveTimer = 0;
let localHost = null; // Firefox: the host is here

async function readJobs() {
  if (jobs) return jobs;
  const stored = (await chrome.storage.local.get(KEY.TURBO_JOBS).catch(() => ({})))[KEY.TURBO_JOBS];
  jobs = Array.isArray(stored) ? stored.filter((job) => job && typeof job.id === 'string' && typeof job.url === 'string') : [];
  return jobs;
}
function saveJobs(now = false) {
  clearTimeout(saveTimer);
  const write = () => { saveTimer = 0; return chrome.storage.local.set({ [KEY.TURBO_JOBS]: jobs || [] }).catch(() => {}); };
  if (now) return write();
  saveTimer = setTimeout(write, SAVE_MILLISECONDS);
  return Promise.resolve();
}
const findJob = (id) => (jobs || []).find((job) => job.id === id) || null;
function dropJob(id) {
  jobs = (jobs || []).filter((job) => job.id !== id);
  return saveJobs(true);
}
/** The turbo downloads not yet saved, as kept. */
export const turboJobs = async () => [...(await readJobs())];

// ------------------------------------------------------------------------------------------------------ the host
async function send(command) {
  if (TURBO_IN_BACKGROUND) {
    localHost ||= createTurboHost({ report: (report) => { turboReport(report).catch(() => {}); } });
    if (command.command === 'start') { localHost.start(command.job, command.settings); return { ok: true }; }
    if (command.command === 'stop') return { ok: localHost.stop(command.id, command.reason) };
    if (command.command === 'release') { await localHost.release(command.id); return { ok: true }; }
    if (command.command === 'limit') { localHost.limit(command.bytesPerSecond); return { ok: true }; }
    return { ok: true, ...localHost.list() };
  }
  if (command.command !== 'list' || (jobs || []).some((job) => job.state === 'running' || job.state === 'saving')) await holdOffscreen(true).catch(() => {});
  return (await chrome.runtime.sendMessage({ type: MESSAGE.TURBO_HOST, ...command }).catch(() => null)) || { ok: false, running: [], finished: [] };
}
// The offscreen document stays open while one runs or waits to be saved, and closes after.
async function syncHost() {
  const busy = (jobs || []).some((job) => job.state === 'running' || job.state === 'saving');
  if (!TURBO_IN_BACKGROUND && !busy) await holdOffscreen(false);
  const unfinished = (jobs || []).some((job) => job.state !== 'failed' && job.state !== 'paused');
  const alarm = await chrome.alarms.get(TURBO_ALARM).catch(() => null);
  if (unfinished && !alarm) chrome.alarms.create(TURBO_ALARM, { periodInMinutes: 1 });
  if (!unfinished && alarm) chrome.alarms.clear(TURBO_ALARM);
}
async function settings() {
  const preferences = await hooks.preferences();
  return {
    connections: Math.min(TURBO_START_CONNECTIONS, preferences.downloadTurboConnections || 8), maxConnections: preferences.downloadTurboConnections || 8,
    minSize: (preferences.downloadTurboMinSize || 0) * MEGABYTE, speedLimit: (preferences.downloadSpeedLimit || 0) * 1000, retries: 6,
  };
}
async function run(job) {
  job.state = 'running';
  job.retryAt = 0;
  job.error = '';
  await saveJobs(true);
  if (job.referrer) await hooks.referer([job.url], job.referrer).catch(() => {});
  const { url, referrer, size, etag, lastModified, segments } = job;
  await send({ command: 'start', job: { id: job.id, url, referrer, size, etag, lastModified, segments }, settings: await settings() });
  await syncHost();
}

/**
 * A new turbo download: { url, filename? (inside Downloads, a folder in it too), conflictAction?, referrer?, tabId?, planId? }.
 * Resolves to its id ('' when it can't be one: not a web address).
 */
export async function startTurbo(options) {
  if (!/^https?:\/\//i.test(options.url || '')) return '';
  await readJobs();
  const job = {
    id: `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, url: options.url, filename: sanitizePath(options.filename || ''),
    conflictAction: options.conflictAction || 'uniquify', referrer: options.referrer || '', tabId: Number.isInteger(options.tabId) ? options.tabId : -1,
    planId: options.planId || '', size: 0, etag: '', lastModified: '', segments: null, state: 'running', done: 0, speed: 0, connections: 0,
    attempts: 0, retryAt: 0, error: '', name: options.filename ? downloadName({ filename: options.filename }) : downloadName({ url: options.url }), created: Date.now(), downloadId: -1,
  };
  jobs.push(job);
  while (jobs.length > JOBS_MAX) jobs.shift();
  await run(job);
  return job.id;
}

const eventOf = (job) => ({ id: `turbo:${job.id}`, name: job.name, own: true, tabId: job.tabId, turbo: job.id });
/** What the page running them tells (MESSAGE.TURBO_REPORT; Firefox: called directly). */
export async function turboReport(report) {
  await readJobs();
  const job = report && findJob(report.id);
  if (!job) {
    if (report && report.kind === 'done') send({ command: 'release', id: report.id });
    return;
  }
  switch (report.kind) {
    case 'probed':
      Object.assign(job, { size: report.size, etag: report.etag, lastModified: report.lastModified, mime: report.mime });
      if (report.fresh) Object.assign(job, { segments: null, done: 0 });
      if (report.name && !job.filename) job.name = report.name;
      await saveJobs(true);
      if (job.attempts) hooks.event('resumed', eventOf(job)); else hooks.event('started', eventOf(job));
      return;
    case 'progress':
      Object.assign(job, { done: report.done, speed: Math.round(report.speed), connections: report.connections, segments: report.segments });
      return saveJobs();
    case 'save':
      job.segments = report.segments;
      return saveJobs();
    case 'fallback': {
      await dropJob(job.id);
      await syncHost();
      const options = { url: job.url, conflictAction: job.conflictAction };
      if (job.filename) options.filename = job.filename;
      return hooks.fallback(options, job);
    }
    case 'done': {
      job.state = 'saving';
      job.done = job.size;
      job.speed = 0;
      await saveJobs(true);
      const filename = (await folderedName(job.url, job.filename || sanitizePath(String(job.name || downloadName({ url: job.url })).replace(/[\\/]/g, '_')))) || 'download';
      try {
        job.downloadId = await downloadNamed({ url: report.url, filename, conflictAction: job.conflictAction, saveAs: false });
        await saveJobs(true);
        hooks.event('saving', { ...eventOf(job), downloadId: job.downloadId });
      } catch (error) {
        job.state = 'failed';
        job.error = String((error && error.message) || error).slice(0, 200);
        await saveJobs(true);
        hooks.event('failed', eventOf(job));
      }
      return syncHost();
    }
    case 'stopped':
      if (report.reason === 'cancel') await dropJob(job.id);
      else if (job.state === 'running') { job.state = 'paused'; await saveJobs(true); }
      return syncHost();
    case 'failed': {
      const limit = (await hooks.preferences()).downloadRetryLimit || 5;
      job.error = report.error || '';
      if (report.changed) Object.assign(job, { segments: null, done: 0, size: 0, etag: '', lastModified: '' });
      job.attempts++;
      const permanent = [401, 403, 404, 410].includes(report.status);
      if (!permanent && job.attempts <= limit) {
        job.state = 'waiting';
        job.retryAt = Date.now() + backoffDelay(job.attempts, { base: 5000, max: 5 * 60 * 1000 });
        await saveJobs(true);
        hooks.event('interrupted', { ...eventOf(job), retryAt: job.retryAt });
      } else {
        job.state = 'failed';
        await saveJobs(true);
        hooks.event('failed', eventOf(job));
      }
      return syncHost();
    }
    default:
  }
}

/** downloads.onChanged: a finished turbo download saved by the browser: its copy in the extension's storage goes. */
export async function turboDownloadChanged(delta) {
  if (!delta || !delta.state || delta.state.current === 'in_progress') return;
  await readJobs();
  const job = jobs.find((candidate) => candidate.downloadId === delta.id);
  if (!job) return;
  if (delta.state.current === 'complete') {
    await send({ command: 'release', id: job.id });
    await dropJob(job.id);
  } else {
    job.state = 'failed';
    job.error = 'save';
    await saveJobs(true);
  }
  await syncHost();
}

/**
 * The alarm, the browser starting, the connection coming back (`now`: whatever is waiting goes at once): those that should
 * be running and aren't (their page was closed) go on from their saved parts, those whose wait is over are tried again.
 */
export async function turboWatch({ now = false } = {}) {
  await readJobs();
  if (!jobs.length) { await syncHost(); return; }
  const online = typeof navigator === 'undefined' || navigator.onLine !== false;
  const host = await send({ command: 'list' });
  const running = new Set(host.running || []), finished = new Set(host.finished || []);
  for (const job of [...jobs]) {
    if (job.state === 'running' && !running.has(job.id)) await run(job);
    else if (job.state === 'waiting' && online && (now || job.retryAt <= Date.now())) await run(job);
    else if (job.state === 'saving' && !finished.has(job.id)) {
      const [item] = job.downloadId >= 0 ? await chrome.downloads.search({ id: job.downloadId }).catch(() => []) : [];
      if (item && item.state === 'complete') { await send({ command: 'release', id: job.id }); await dropJob(job.id); }
      else if (!item || item.state === 'interrupted') await run(job); // (its blob: address died with its page: the file is read again)
    }
  }
  await syncHost();
}

/** The download page's buttons: { action: 'turbo-pause' | 'turbo-resume' | 'turbo-cancel', id }. */
export async function turboAction(message) {
  await readJobs();
  const job = findJob(message.id);
  if (!job) return { ok: false };
  if (message.action === 'turbo-pause') {
    if (job.state === 'running') { const stopped = await send({ command: 'stop', id: job.id, reason: 'pause' }); if (!stopped.ok) { job.state = 'paused'; await saveJobs(true); } }
    else if (job.state === 'waiting') { job.state = 'paused'; await saveJobs(true); }
  } else if (message.action === 'turbo-resume') {
    if (['paused', 'waiting', 'failed'].includes(job.state)) { job.attempts = job.state === 'failed' ? 0 : job.attempts; await run(job); }
  } else if (message.action === 'turbo-cancel') {
    const stopped = await send({ command: 'stop', id: job.id, reason: 'cancel' });
    if (!stopped.ok || job.state !== 'running') { await send({ command: 'release', id: job.id }); await dropJob(job.id); }
  } else return { ok: false };
  await syncHost();
  return { ok: true };
}
/** Settings changed: the speed limit of those running. */
export async function turboPreferencesChanged() {
  if (!(await readJobs()).some((job) => job.state === 'running')) return;
  const { speedLimit } = await settings();
  await send({ command: 'limit', bytesPerSecond: speedLimit });
}
/** How many run now. */
export const turboRunning = async () => (await readJobs()).filter((job) => job.state === 'running' || job.state === 'saving').length;

/**
 * Starts it: `preferences()`, `event(kind, details)` (a moment of one: background.js may say so on the page), `fallback(options,
 * job)` (one turbo can't help, downloaded the usual way), `referer(urls, referrer)` (the page it came from sent as Referer).
 */
export function watchTurbo(options) {
  hooks = { ...hooks, ...options };
}
