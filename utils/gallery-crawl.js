// Download gallery… in the background: the crawls (utils/gallery.js) and the numbered patterns (utils/url-pattern.js) run
// here, so they go on while the switcher is closed. A page is fetched with the site's cookies and the page as Referer (the
// downloader's own fetch: utils/media-downloads.js), never opened in a tab, and read in the offscreen document (Chrome's
// worker has no DOMParser) or right here (Firefox's background page has one). The jobs, with what they found, are kept in
// storage.session (KEY.GALLERY_JOBS: the switcher's review and the download page read them there), the latest few only.

import { KEY, MESSAGE } from './constants.js';
import { crawlGallery, checkAll, readGalleryPage, GALLERY_LIMITS } from './gallery.js';
import { expandPattern } from './url-pattern.js';
import { timedFetch, probeFile, useReferer } from './media-downloads.js';
import { withOffscreen } from './offscreen.js';
import { PARSES_IN_BACKGROUND } from './browser.js';
import { extensionOf, kindOfFormat } from './media-files.js';

const JOBS_KEPT = 5;
const PAGE_MILLISECONDS = 30_000; // one page's fetch at most
const PAGE_BYTES = 5_000_000; // one page's HTML read at most
const SAVE_MILLISECONDS = 400; // a job's progress written at most this often
const controllers = new Map(); // running job id -> AbortController (a job with none, after the worker stopped: interrupted)
let finished = () => {};
let writing = Promise.resolve();

/** What to do when a job ends (background.js: the toast on its page). */
export function onGalleryFinished(callback) { finished = callback; }

const isWebUrl = (url) => /^https?:\/\//i.test(String(url || ''));
const newId = () => `g${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

async function readJobs() {
  const stored = await chrome.storage.session.get(KEY.GALLERY_JOBS).catch(() => ({}));
  const jobs = stored[KEY.GALLERY_JOBS];
  return jobs && typeof jobs === 'object' ? jobs : {};
}
// Changes the stored jobs one at a time (`change(jobs)` changes them in place).
function updateJobs(change) {
  writing = writing.then(async () => {
    const jobs = await readJobs();
    change(jobs);
    const ids = Object.keys(jobs).sort((a, b) => (jobs[b].started || 0) - (jobs[a].started || 0));
    for (const id of ids.slice(JOBS_KEPT)) if (!controllers.has(id)) delete jobs[id];
    await chrome.storage.session.set({ [KEY.GALLERY_JOBS]: jobs }).catch(() => {});
  }).catch(() => {});
  return writing;
}

/** A job as the switcher shows it (a running one whose worker stopped since: interrupted). */
const shown = (job) => (job && job.status === 'running' && !controllers.has(job.id) ? { ...job, status: 'interrupted' } : job);

// One page of the gallery: its HTML (else why not), as crawlGallery wants it.
async function fetchPage(url, referer) {
  if (!isWebUrl(url)) return { ok: false, status: 0 };
  await useReferer([url], referer);
  const response = await timedFetch(url, { headers: { Accept: 'text/html,application/xhtml+xml' } }, PAGE_MILLISECONDS).catch(() => null);
  if (!response) return { ok: false, status: 0 };
  const type = (response.headers.get('content-type') || '').toLowerCase();
  if (response.ok && type && !/html|xml/.test(type)) { try { response.body && response.body.cancel(); } catch {} return { ok: false, status: 415 }; }
  const html = response.ok ? (await response.text().catch(() => '')).slice(0, PAGE_BYTES) : '';
  return { ok: response.ok, status: response.status, html, url: response.url || url, retryAfter: response.headers.get('retry-after') || '' };
}
// One page read: in the background (Firefox), else in the offscreen document (open for the whole crawl).
function parsePage(html, url, options) {
  if (PARSES_IN_BACKGROUND) return readGalleryPage(new DOMParser().parseFromString(html, 'text/html'), url, options);
  return chrome.runtime.sendMessage({ type: MESSAGE.GALLERY_PARSE, html, url, options });
}

// What the review shows of an item.
const itemOf = (item, index) => ({
  key: `${index}:${item.url}`.slice(0, 2100), url: item.url, thumb: item.thumb || '', kind: item.kind || 'image', format: item.format || extensionOf(item.url) || 'jpg',
  width: item.width || 0, height: item.height || 0, size: item.size || 0, name: item.name || '', page: item.page || 0, pageUrl: item.pageUrl || '',
});

/**
 * Starts a job: { mode: 'pages', start, options: { maxPages, delay (seconds), sameSite, selector, videos } } crawls a gallery;
 * { mode: 'pattern', pattern, options: { check } } lists a pattern's addresses (with `check`, only those that are there).
 * `tab`: the page it was started from (its address is the Referer; its private window, the job's). Answers { ok, id }.
 */
export async function startGallery(tab, message) {
  const mode = message.mode === 'pattern' ? 'pattern' : 'pages';
  const options = message.options && typeof message.options === 'object' ? message.options : {};
  const referer = tab && isWebUrl(tab.url) ? tab.url : '';
  const id = newId();
  const job = {
    id, mode, status: 'running', reason: '', pages: 0, errors: 0, checked: 0, total: 0, capped: false, items: [], started: Date.now(), finished: 0,
    tabId: tab ? tab.id : -1, incognito: !!(tab && tab.incognito), title: '', start: '', pattern: '',
    options: {
      maxPages: Math.max(1, Math.min(GALLERY_LIMITS.MAX_PAGES, Math.round(Number(options.maxPages)) || GALLERY_LIMITS.PAGES)),
      delay: Math.max(0, Math.min(GALLERY_LIMITS.MAX_DELAY / 1000, Number.isFinite(Number(options.delay)) ? Number(options.delay) : GALLERY_LIMITS.DELAY / 1000)),
      sameSite: options.sameSite !== false, selector: typeof options.selector === 'string' ? options.selector.slice(0, 2000) : '', videos: options.videos === true, check: options.check === true,
    },
  };
  if (mode === 'pages') {
    if (!isWebUrl(message.start)) return { ok: false, error: 'url' };
    job.start = String(message.start).slice(0, 2000);
  } else {
    const expanded = expandPattern(String(message.pattern || '').slice(0, 2000));
    if (expanded.error) return { ok: false, error: expanded.error };
    Object.assign(job, { pattern: String(message.pattern).slice(0, 2000), start: expanded.urls[0], total: expanded.urls.length, capped: expanded.capped });
  }
  const controller = new AbortController();
  controllers.set(id, controller);
  await updateJobs((jobs) => { jobs[id] = job; });
  const run = mode === 'pages' ? () => crawlPages(job, referer, controller.signal) : () => listPattern(job, referer, controller.signal);
  (PARSES_IN_BACKGROUND || mode === 'pattern' ? run() : withOffscreen(run))
    .catch(() => ({ reason: 'error' }))
    .then(async (result) => {
      const cancelled = controller.signal.aborted;
      controllers.delete(id);
      let ended = null;
      await updateJobs((jobs) => {
        if (!jobs[id]) return;
        Object.assign(jobs[id], { status: cancelled ? 'cancelled' : result.reason === 'error' && !jobs[id].items.length ? 'error' : 'done', reason: cancelled ? 'cancelled' : result.reason, finished: Date.now() });
        ended = jobs[id];
      });
      if (ended && !cancelled) finished(ended);
    });
  return { ok: true, id };
}

async function crawlPages(job, referer, signal) {
  let items = [], last = 0, pending = null;
  const save = (fields, now = false) => {
    pending = { ...(pending || {}), ...fields };
    if (!now && Date.now() - last < SAVE_MILLISECONDS) return null;
    last = Date.now();
    const change = pending;
    pending = null;
    return updateJobs((jobs) => { if (jobs[job.id]) Object.assign(jobs[job.id], change, { items }); });
  };
  const result = await crawlGallery({
    start: job.start, maxPages: job.options.maxPages, delay: job.options.delay * 1000, sameSite: job.options.sameSite, selector: job.options.selector, videos: job.options.videos, signal,
    fetchPage: (url) => fetchPage(url, referer || job.start),
    parse: parsePage,
    sleep: (milliseconds) => new Promise((resolve) => {
      const timer = setTimeout(resolve, milliseconds);
      signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
    }),
    onPage: ({ page, items: found, title }) => {
      items = items.concat(found.map((item, index) => itemOf(item, items.length + index)));
      return save({ pages: page, ...(page === 1 && title ? { title } : {}) }, true);
    },
    onError: () => { job.errors = (job.errors || 0) + 1; return save({ errors: job.errors }, true); },
  });
  await save({ pages: result.pages, errors: result.errors }, true);
  return result;
}

async function listPattern(job, referer, signal) {
  const { urls } = expandPattern(job.pattern);
  const item = (url, index, probe = null) => itemOf({
    url, kind: (probe && probe.kind) || kindOfFormat(extensionOf(url)) || 'image', format: (probe && probe.format) || extensionOf(url), size: (probe && probe.size) || 0, page: 0,
  }, index);
  if (!job.options.check) {
    await updateJobs((jobs) => { if (jobs[job.id]) Object.assign(jobs[job.id], { items: urls.map((url, index) => item(url, index)), checked: urls.length }); });
    return { reason: 'end' };
  }
  await useReferer(urls, referer);
  const found = [];
  let checked = 0, last = 0;
  const save = () => updateJobs((jobs) => { if (jobs[job.id]) Object.assign(jobs[job.id], { items: found.slice().sort((a, b) => Number(a.key.split(':')[0]) - Number(b.key.split(':')[0])), checked }); });
  await checkAll(urls, probeFile, {
    signal,
    onResult: (url, probe, index) => {
      checked++;
      if (probe) found.push(item(url, index, probe));
      if (Date.now() - last >= SAVE_MILLISECONDS) { last = Date.now(); return save(); }
      return null;
    },
  });
  await save();
  return { reason: signal.aborted ? 'cancelled' : 'end' };
}

/** The switcher's MESSAGE.GALLERY: start, cancel, get (one job, else the latest), list (every job, without items), remove. */
export async function galleryAction(message, tab) {
  switch (message.action) {
    case 'start': return startGallery(tab, message);
    case 'cancel': {
      const controller = controllers.get(message.id);
      if (controller) controller.abort();
      else await updateJobs((jobs) => { if (jobs[message.id] && jobs[message.id].status === 'running') Object.assign(jobs[message.id], { status: 'cancelled', reason: 'cancelled', finished: Date.now() }); });
      return { ok: true };
    }
    case 'get': {
      const jobs = await readJobs();
      const job = typeof message.id === 'string' && jobs[message.id] ? jobs[message.id]
        : Object.values(jobs).sort((a, b) => (b.started || 0) - (a.started || 0))[0];
      return { ok: true, job: shown(job) || null };
    }
    case 'list': {
      // (the download manager page's lines: each job without its items, their number instead)
      const jobs = Object.values(await readJobs()).sort((a, b) => (b.started || 0) - (a.started || 0));
      return { ok: true, jobs: jobs.map((job) => { const { items, ...rest } = shown(job); return { ...rest, found: (items || []).length }; }) };
    }
    case 'remove': {
      const controller = controllers.get(message.id);
      if (controller) controller.abort();
      await updateJobs((jobs) => { delete jobs[message.id]; });
      return { ok: true };
    }
    default: return { ok: false };
  }
}
