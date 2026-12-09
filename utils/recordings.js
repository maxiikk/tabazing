// Live stream recordings, the background's side (background.js wires it in): it keeps the list of them (KEY.RECORDINGS:
// what the download page shows as they go), asks the page that records them (utils/record-host.js: Chrome's offscreen
// document, Firefox's background itself) to start and stop them, follows what it tells, and once one is finished hands its
// file to the browser's downloads (in the folder Settings choose for it), its copy in the extension's storage deleted
// once the browser has saved it. A recording whose page closed (the browser was closed) can't go on: it is marked as
// interrupted.
import { KEY, MESSAGE } from './constants.js';
import { TURBO_IN_BACKGROUND } from './browser.js';
import { holdOffscreen } from './offscreen.js';
import { downloadNamed, folderedName } from './download-names.js';
import { sanitizePath } from './download-manager.js';

const SAVE_MILLISECONDS = 1000;
const JOBS_MAX = 20;
const BUSY = ['recording', 'finishing', 'saving'];

let hooks = { event() {}, referer: async () => {} };
let jobs = null;
let saveTimer = 0;
let localHost = null; // Firefox: the host is here (loaded when first needed: Chrome's service worker never loads Mediabunny)

async function readJobs() {
  if (jobs) return jobs;
  const stored = (await chrome.storage.local.get(KEY.RECORDINGS).catch(() => ({})))[KEY.RECORDINGS];
  jobs = Array.isArray(stored) ? stored.filter((job) => job && typeof job.id === 'string' && Array.isArray(job.tracks)) : [];
  return jobs;
}
function saveJobs(now = false) {
  clearTimeout(saveTimer);
  const write = () => { saveTimer = 0; return chrome.storage.local.set({ [KEY.RECORDINGS]: jobs || [] }).catch(() => {}); };
  if (now) return write();
  saveTimer = setTimeout(write, SAVE_MILLISECONDS);
  return Promise.resolve();
}
const findJob = (id) => (jobs || []).find((job) => job.id === id) || null;
function dropJob(id) {
  jobs = (jobs || []).filter((job) => job.id !== id);
  return saveJobs(true);
}
/** The recordings, as kept. */
export const recordings = async () => [...(await readJobs())];

async function send(command) {
  if (TURBO_IN_BACKGROUND) {
    const { createRecordHost, recordCommand } = await import('./record-host.js');
    localHost ||= createRecordHost({ report: (report) => { recordReport(report).catch(() => {}); } });
    return recordCommand(localHost, command);
  }
  if (command.command !== 'list' || (jobs || []).some((job) => BUSY.includes(job.state))) await holdOffscreen(true, 'record').catch(() => {});
  return (await chrome.runtime.sendMessage({ type: MESSAGE.RECORD_HOST, ...command }).catch(() => null)) || { ok: false, running: [], finished: [] };
}
// The offscreen document stays open while one records or waits to be saved.
async function syncHost() {
  if (!TURBO_IN_BACKGROUND && !(jobs || []).some((job) => BUSY.includes(job.state))) await holdOffscreen(false, 'record');
}

/**
 * A new recording: { format: 'hls' | 'dash', url (the stream's playlist), title?, tabId?, incognito?, referrer?, start: 'now' |
 * 'rewind', limits: { seconds, bytes }, tracks: [{ url, kind, representation?, language?, name? }] }. Resolves to its id.
 */
export async function startRecording(options) {
  const tracks = (options.tracks || []).filter((track) => track && /^https?:\/\//i.test(track.url || ''));
  if (!tracks.length) return '';
  await readJobs();
  const job = {
    id: `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, format: options.format === 'dash' ? 'dash' : 'hls', url: options.url || tracks[0].url,
    title: String(options.title || '').slice(0, 200), tabId: Number.isInteger(options.tabId) ? options.tabId : -1, incognito: options.incognito === true,
    start: options.start === 'rewind' ? 'rewind' : 'now', limits: { seconds: Math.max(0, Number(options.limits?.seconds) || 0), bytes: Math.max(0, Number(options.limits?.bytes) || 0) },
    tracks: tracks.map(({ url, kind, representation, language, name }) => ({ url, kind: kind === 'audio' ? 'audio' : 'video', ...(representation ? { representation } : {}), language: language || '', name: name || '' })),
    state: 'recording', created: Date.now(), elapsed: 0, bytes: 0, segments: 0, gaps: 0, bitrate: 0, error: '', reason: '', downloadId: -1, drm: [],
  };
  jobs.push(job);
  while (jobs.length > JOBS_MAX) {
    const old = jobs.findIndex((entry) => !BUSY.includes(entry.state));
    if (old < 0) break;
    jobs.splice(old, 1);
  }
  await saveJobs(true);
  if (options.referrer) await hooks.referer(tracks.map((track) => track.url), options.referrer).catch(() => {});
  const { id, format, start, limits } = job;
  await send({ command: 'start', job: { id, format, start, limits, tracks: job.tracks } });
  return id;
}

const eventOf = (job) => ({ id: `record:${job.id}`, record: job.id, name: job.title, tabId: job.tabId, incognito: job.incognito });
/** What the recordings' page tells (MESSAGE.RECORD_REPORT; Firefox: called directly). */
export async function recordReport(report) {
  await readJobs();
  const job = report && findJob(report.id);
  if (!job) {
    if (report && report.kind === 'done') send({ command: 'release', id: report.id });
    return;
  }
  if (!TURBO_IN_BACKGROUND && BUSY.includes(job.state)) holdOffscreen(true, 'record').catch(() => {}); // (the service worker may have started again)
  switch (report.kind) {
    case 'started':
      job.started = report.at || Date.now();
      await saveJobs(true);
      return hooks.event('record-started', eventOf(job));
    case 'progress':
      Object.assign(job, { elapsed: report.elapsed, bytes: report.bytes, segments: report.segments, gaps: report.gaps, bitrate: report.bitrate, seconds: report.seconds });
      return saveJobs();
    case 'finishing':
      Object.assign(job, { state: 'finishing', reason: report.reason || '' });
      return saveJobs(true);
    case 'done': {
      Object.assign(job, { state: 'saving', bytes: report.size, extension: report.extension, remuxed: report.remuxed, reason: report.reason || job.reason, gaps: report.gaps ?? job.gaps });
      await saveJobs(true);
      const base = sanitizePath(String(job.title || 'recording').replace(/[\\/]/g, '_')).slice(0, 120) || 'recording';
      const stamp = new Date(job.created).toISOString().slice(0, 16).replace(/[T:]/g, '-');
      const filename = (await folderedName(job.url, `${base} ${stamp}.${report.extension}`)) || `${base} ${stamp}.${report.extension}`;
      try {
        job.downloadId = await downloadNamed({ url: report.url, filename, conflictAction: 'uniquify', saveAs: false });
        await saveJobs(true);
        hooks.event('record-stopped', { ...eventOf(job), reason: job.reason, size: job.bytes, gaps: job.gaps, remuxed: job.remuxed });
      } catch (error) {
        Object.assign(job, { state: 'failed', error: String((error && error.message) || error).slice(0, 200) });
        await saveJobs(true);
        hooks.event('record-failed', { ...eventOf(job), error: job.error });
      }
      return syncHost();
    }
    case 'stopped':
      await dropJob(job.id);
      return syncHost();
    case 'failed':
      Object.assign(job, { state: 'failed', error: report.error || '', drm: Array.isArray(report.drm) ? report.drm : [] });
      await saveJobs(true);
      hooks.event('record-failed', { ...eventOf(job), error: job.error, drm: job.drm });
      return syncHost();
    default:
  }
}

/** downloads.onChanged: a finished recording saved by the browser: its copy in the extension's storage goes. */
export async function recordDownloadChanged(delta) {
  if (!delta || !delta.state || delta.state.current === 'in_progress') return;
  await readJobs();
  const job = jobs.find((candidate) => candidate.downloadId === delta.id && candidate.state === 'saving');
  if (!job) return;
  await send({ command: 'release', id: job.id });
  if (delta.state.current === 'complete') await dropJob(job.id);
  else { Object.assign(job, { state: 'failed', error: 'save' }); await saveJobs(true); }
  await syncHost();
}

/** The browser starting, the background waking: those whose page closed while they recorded can't go on. */
export async function recordWatch() {
  await readJobs();
  if (!jobs.some((job) => BUSY.includes(job.state))) { await syncHost(); return; }
  const host = await send({ command: 'list' });
  const running = new Set(host.running || []), finished = new Set(host.finished || []);
  for (const job of jobs) {
    if ((job.state === 'recording' || job.state === 'finishing') && !running.has(job.id)) Object.assign(job, { state: 'failed', error: 'interrupted' });
    else if (job.state === 'saving' && !finished.has(job.id)) {
      const [item] = job.downloadId >= 0 ? await chrome.downloads.search({ id: job.downloadId }).catch(() => []) : [];
      if (item && item.state === 'complete') job.state = 'gone';
      else if (!item || item.state === 'interrupted') Object.assign(job, { state: 'failed', error: 'interrupted' });
    }
  }
  jobs = jobs.filter((job) => job.state !== 'gone');
  await saveJobs(true);
  await syncHost();
}

/** The buttons (the download page, the toast): { action: 'record-stop' | 'record-cancel' | 'record-remove', id }. */
export async function recordAction(message) {
  await readJobs();
  const job = findJob(message.id);
  if (!job) return { ok: false };
  if (message.action === 'record-stop' || message.action === 'record-cancel') {
    const reason = message.action === 'record-cancel' ? 'cancel' : 'stop';
    const stopped = job.state === 'recording' ? await send({ command: 'stop', id: job.id, reason }) : { ok: false };
    if (!stopped.ok && job.state === 'recording') { Object.assign(job, { state: 'failed', error: 'interrupted' }); await saveJobs(true); }
  } else if (message.action === 'record-remove') {
    if (BUSY.includes(job.state)) return { ok: false };
    await dropJob(job.id);
  } else return { ok: false };
  await syncHost();
  return { ok: true };
}

/** Starts it: `event(kind, details)` (background.js may say so on the page), `referer(urls, referrer)`. */
export function watchRecordings(options) {
  hooks = { ...hooks, ...options };
}
