// The download manager page: the media downloader's downloads that need more than the browser's own (utils/media-downloads.js
// leaves them in storage.session as downloadJobKey(id)): several connections at once, a speed limit, retries, and streams
// (HLS, DASH: their parts fetched and joined). Each file is saved through the browser's downloads once it is whole.
import { downloadJobKey } from './utils/constants.js';
import { localizePage, loadLang, uiLang } from './utils/i18n.js';
import { translate } from './utils/translations.js';
import { applyAccent } from './utils/accent.js';
import { getPreferences } from './utils/store.js';
import { Transfer, createLimiter, planStream, CANCELLED } from './utils/downloader.js';
import { formatBytes, formatDuration, isStream } from './utils/media-files.js';

await loadLang();
applyAccent((await getPreferences().catch(() => ({}))).accent);
localizePage();
document.title = translate('downloadPageTitle');

const MAX_RUNNING = 3;
const SPEEDS = [0, 256e3, 512e3, 1e6, 2e6, 5e6, 10e6, 20e6];
const JOB_PREFIX = downloadJobKey('');
const jobs = []; // newest first: { ...the job, state, error, loaded, total, done, count, speed, transfers, limiter, saved: [download ids], row }
const elements = {
  list: document.getElementById('list'), empty: document.getElementById('empty'), summary: document.getElementById('summary'),
  speed: document.getElementById('speed'), clear: document.getElementById('clear'), keepOpen: document.getElementById('keep-open'),
};
const blobUrls = new Map(); // download id -> the object URL it was saved from (let go once saved)

const bytes = (count) => formatBytes(count, uiLang());
const makeElement = (tag, className, text, testid) => {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  if (testid) element.dataset.testid = testid;
  return element;
};

// ------------------------------------------------------------------------------------------------------- speed limit
for (const speed of ['', ...SPEEDS]) {
  const option = makeElement('option', '', speed === '' ? translate('downloadSpeedOwn') : speed === 0 ? translate('downloadNoLimit') : formatBytes(speed, uiLang(), true), 'download-speed-option');
  option.value = String(speed);
  elements.speed.append(option);
}
elements.speed.addEventListener('change', () => {
  for (const job of jobs) if (job.limiter) job.limiter.set(currentLimit(job));
});
const currentLimit = (job) => (elements.speed.value === '' ? job.speedLimit || 0 : Number(elements.speed.value) || 0);

// ------------------------------------------------------------------------------------------------------------ the jobs
async function takeJobs() {
  const stored = await chrome.storage.session.get(null).catch(() => ({}));
  const keys = Object.keys(stored).filter((key) => key.startsWith(JOB_PREFIX));
  if (!keys.length) return;
  await chrome.storage.session.remove(keys).catch(() => {});
  const fresh = keys.map((key) => stored[key]).filter((job) => job && typeof job.url === 'string' && !jobs.some((known) => known.id === job.id))
    .sort((a, b) => (a.created || 0) - (b.created || 0));
  for (const job of fresh) {
    jobs.unshift({ ...job, state: 'waiting', error: '', loaded: 0, total: 0, done: 0, count: 0, speed: 0, transfers: [], saved: [], live: false });
  }
  render();
  startWaiting();
}

function startWaiting() {
  let running = jobs.filter((job) => job.state === 'running' || job.state === 'paused').length;
  for (const job of [...jobs].reverse()) {
    if (running >= MAX_RUNNING) break;
    if (job.state !== 'waiting') continue;
    running++;
    run(job);
  }
  render();
}

const fetchFile = (url, init = {}) => fetch(url, { ...init });

async function run(job) {
  Object.assign(job, { state: 'running', error: '', loaded: 0, total: 0, done: 0, count: 0, speed: 0, transfers: [], live: false, startedAt: Date.now() });
  job.limiter = createLimiter(currentLimit(job));
  render();
  try {
    const tracks = isStream(job.format)
      ? await planStream(job.url, { fetch: fetchFile, variant: job.variant, audio: job.audio !== false })
      : [{ role: job.kind === 'audio' ? 'audio' : 'video', type: 'file', url: job.url, extension: job.extension, mime: '' }];
    job.live = tracks.some((track) => track.type === 'live');
    const results = await Promise.all(tracks.map((track) => {
      const transfer = new Transfer({ fetch: fetchFile, connections: job.connections, retries: job.retries, limiter: job.limiter, mime: track.mime, onProgress: () => progress(job) });
      job.transfers.push(transfer);
      const blob = track.type === 'segments' ? transfer.segments(track.segments) : track.type === 'live' ? transfer.live(track.url) : transfer.file(track.url);
      return blob.then((data) => ({ track, data }));
    }));
    if (job.state === 'cancelled') return;
    job.state = 'saving';
    render();
    const separate = results.length > 1;
    for (const { track, data } of results) {
      const name = separate && track.role === 'audio' ? translate('downloadAudioName', { name: job.name }) : job.name;
      await save(job, data, `${name}.${track.extension || job.extension}`);
    }
    job.state = 'done';
    job.size = results.reduce((sum, result) => sum + result.data.size, 0);
  } catch (error) {
    if (job.state === 'cancelled' || (error && error.message === CANCELLED)) job.state = 'cancelled';
    else {
      job.state = 'failed';
      job.error = error && error.message === 'protected' ? translate('downloadProtected') : translate('downloadFailed', { reason: String((error && error.message) || error).slice(0, 80) });
    }
  } finally {
    job.transfers = [];
    job.limiter = null;
    render();
    startWaiting();
  }
}

async function save(job, data, fileName) {
  const url = URL.createObjectURL(data);
  try {
    const id = await chrome.downloads.download({ url, filename: job.folder ? `${job.folder}/${fileName}` : fileName, conflictAction: job.conflict || 'uniquify', saveAs: job.saveAs === true });
    job.saved.push(id);
    blobUrls.set(id, url);
  } catch (error) { URL.revokeObjectURL(url); throw error; }
}

chrome.downloads.onChanged.addListener((delta) => {
  if (!delta.state || !blobUrls.has(delta.id) || delta.state.current === 'in_progress') return;
  URL.revokeObjectURL(blobUrls.get(delta.id));
  blobUrls.delete(delta.id);
  const job = jobs.find((entry) => entry.saved.includes(delta.id));
  if (job && delta.state.current === 'complete' && job.showWhenDone && job.saved[job.saved.length - 1] === delta.id) chrome.downloads.show(delta.id);
});

// How fast, from what came in over the last seconds.
function progress(job) {
  const loaded = job.transfers.reduce((sum, transfer) => sum + transfer.loaded, 0);
  job.total = job.transfers.reduce((sum, transfer) => sum + transfer.total, 0);
  job.done = job.transfers.reduce((sum, transfer) => sum + transfer.done, 0);
  job.count = job.transfers.reduce((sum, transfer) => sum + transfer.count, 0);
  job.loaded = loaded;
  renderSoon();
}
setInterval(() => {
  for (const job of jobs) {
    if (job.state !== 'running') { job.speed = 0; job.lastLoaded = job.loaded; continue; }
    const now = Math.max(0, job.loaded - (job.lastLoaded || 0));
    job.lastLoaded = job.loaded;
    job.speed = job.speed ? job.speed * 0.6 + now * 0.4 : now;
  }
  renderSoon();
}, 1000);

function act(job, action) {
  if (action === 'pause' && job.state === 'running') { job.transfers.forEach((transfer) => transfer.pause()); job.state = 'paused'; }
  else if (action === 'resume' && job.state === 'paused') { job.transfers.forEach((transfer) => transfer.resume()); job.state = 'running'; }
  else if (action === 'cancel' && ['running', 'paused', 'waiting'].includes(job.state)) { job.transfers.forEach((transfer) => transfer.cancel()); job.state = 'cancelled'; startWaiting(); }
  else if (action === 'stop' && job.live) job.transfers.forEach((transfer) => transfer.stop());
  else if (action === 'retry' && ['failed', 'cancelled'].includes(job.state)) { job.state = 'waiting'; startWaiting(); }
  else if (action === 'show' && job.saved.length) chrome.downloads.show(job.saved[job.saved.length - 1]);
  else if (action === 'remove' && !['running', 'paused'].includes(job.state)) jobs.splice(jobs.indexOf(job), 1);
  render();
}

elements.clear.addEventListener('click', () => {
  for (let i = jobs.length - 1; i >= 0; i--) if (['done', 'failed', 'cancelled'].includes(jobs[i].state)) jobs.splice(i, 1);
  render();
});
window.addEventListener('beforeunload', (event) => {
  if (jobs.some((job) => ['running', 'paused', 'waiting', 'saving'].includes(job.state))) { event.preventDefault(); event.returnValue = ''; }
});

// ------------------------------------------------------------------------------------------------------------ drawing
let renderTimer = 0;
function renderSoon() { if (!renderTimer) renderTimer = setTimeout(() => { renderTimer = 0; render(); }, 200); }

/** The row's status line: how much of how much, how fast, how long left; or how it ended. */
function statusOf(job) {
  if (job.state === 'waiting') return translate('downloadWaiting');
  if (job.state === 'saving') return translate('downloadSaving');
  if (job.state === 'done') return translate('downloadDone', { size: bytes(job.size || job.loaded) });
  if (job.state === 'failed') return job.error;
  if (job.state === 'cancelled') return translate('downloadCancelled');
  const parts = [];
  if (job.live) parts.push(translate('downloadLive', { size: bytes(job.loaded) }));
  else if (!job.transfers.length || (!job.loaded && !job.count)) parts.push(translate('downloadPreparing'));
  else {
    const total = expectedTotal(job);
    parts.push(total ? translate('downloadProgress', { loaded: bytes(job.loaded), total: bytes(total) }) : bytes(job.loaded));
    if (job.count) parts.push(translate('downloadParts', { done: job.done, count: job.count }));
  }
  if (job.state === 'paused') parts.push(translate('downloadPaused'));
  else if (job.speed > 0) {
    parts.push(formatBytes(job.speed, uiLang(), true));
    const total = expectedTotal(job);
    if (total > job.loaded && !job.live) parts.push(translate('downloadTimeLeft', { time: formatDuration((total - job.loaded) / job.speed) }));
  }
  return parts.join(' · ');
}

// The size a download will have: the server's, or for a stream what the parts so far say the rest will be.
function expectedTotal(job) {
  if (job.total) return job.total;
  if (job.count && job.done) return Math.round((job.loaded / job.done) * job.count);
  return job.size || 0;
}

function fraction(job) {
  if (job.state === 'done') return 1;
  const total = expectedTotal(job);
  if (job.count) return job.done / job.count;
  return total ? Math.min(1, job.loaded / total) : 0;
}

const BUTTONS = {
  waiting: ['cancel'], running: ['pause', 'cancel'], paused: ['resume', 'cancel'], saving: [], done: ['show', 'remove'], failed: ['retry', 'remove'], cancelled: ['retry', 'remove'],
};
const BUTTON_LABELS = {
  pause: 'downloadPause', resume: 'downloadResume', cancel: 'cancel', stop: 'downloadStopSave', retry: 'downloadRetry', show: 'downloadShowFile', remove: 'downloadRemove',
};

function rowOf(job) {
  if (job.row) return job.row;
  const row = makeElement('li', 'job', '', 'download-job');
  const nameId = `job-${job.id}`;
  const name = makeElement('span', 'name', '', 'download-job-name');
  name.id = nameId;
  const status = makeElement('span', 'status', '', 'download-job-status');
  const bar = makeElement('div', 'bar', '', 'download-job-progress');
  bar.setAttribute('role', 'progressbar');
  bar.setAttribute('aria-labelledby', nameId);
  bar.setAttribute('aria-valuemin', '0');
  bar.setAttribute('aria-valuemax', '100');
  bar.append(makeElement('i', '', '', 'download-job-fill'));
  const buttons = makeElement('div', 'buttons', '', 'download-job-buttons');
  const text = makeElement('div', 'text', '', 'download-job-text');
  text.append(name, status);
  row.append(text, buttons, bar);
  row.setAttribute('aria-labelledby', nameId);
  job.row = row;
  return row;
}

function render() {
  const rows = jobs.map((job) => {
    const row = rowOf(job);
    row.dataset.state = job.state;
    const extension = isStream(job.format) ? '' : `.${job.extension}`;
    row.querySelector('.name').textContent = `${job.name}${extension}`;
    row.querySelector('.status').textContent = statusOf(job);
    const percent = Math.round(fraction(job) * 100);
    const bar = row.querySelector('.bar');
    bar.setAttribute('aria-valuenow', String(percent));
    bar.setAttribute('aria-valuetext', statusOf(job));
    bar.classList.toggle('busy', job.state === 'running' && !percent && !job.live);
    bar.firstChild.style.width = `${percent}%`;
    const wanted = [...(job.live && ['running', 'paused'].includes(job.state) ? ['stop'] : []), ...BUTTONS[job.state]];
    const buttons = row.querySelector('.buttons');
    if (buttons.dataset.actions !== wanted.join()) {
      const focused = buttons.contains(document.activeElement) ? document.activeElement.dataset.action : '';
      buttons.replaceChildren(...wanted.map((action) => {
        const button = makeElement('button', action === 'cancel' || action === 'remove' ? 'quiet' : '', translate(BUTTON_LABELS[action]), `download-job-${action}`);
        button.type = 'button';
        button.dataset.action = action;
        button.setAttribute('aria-describedby', row.querySelector('.name').id);
        button.addEventListener('click', () => act(job, action));
        return button;
      }));
      buttons.dataset.actions = wanted.join();
      const again = focused && (buttons.querySelector(`[data-action="${focused}"]`) || buttons.querySelector('button'));
      if (again) again.focus(); else if (focused) elements.list.focus();
    }
    return row;
  });
  const current = [...elements.list.children];
  if (current.length !== rows.length || rows.some((row, index) => current[index] !== row)) elements.list.replaceChildren(...rows);
  elements.empty.hidden = jobs.length > 0;
  elements.clear.disabled = !jobs.some((job) => ['done', 'failed', 'cancelled'].includes(job.state));
  const active = jobs.filter((job) => ['running', 'paused', 'saving'].includes(job.state)).length, waiting = jobs.filter((job) => job.state === 'waiting').length;
  elements.keepOpen.hidden = !(active || waiting);
  const summary = jobs.length ? translate('downloadSummary', { active, waiting }) : '';
  if (elements.summary.textContent !== summary) elements.summary.textContent = summary;
  const running = jobs.filter((job) => job.state === 'running');
  const percent = running.length ? Math.round((running.reduce((sum, job) => sum + fraction(job), 0) / running.length) * 100) : -1;
  document.title = percent >= 0 ? translate('downloadPageProgress', { percent }) : translate('downloadPageTitle');
}

elements.list.tabIndex = -1;
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'session' && Object.keys(changes).some((key) => key.startsWith(JOB_PREFIX) && changes[key].newValue)) takeJobs();
});
render();
await takeJobs();
