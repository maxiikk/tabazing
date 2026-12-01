// The media downloader's background half: what each tab's requests were seen to load, the page scans, the sizes asked of
// servers, the downloads, and the deep search and recording put in pages (utils/media-scan.js).
//
// Found three ways, as the open-source downloaders do:
//   1. every response a tab gets (webRequest.onResponseStarted), sorted out by its headers (utils/media-files.js): what plays
//      from hidden players, CSS, workers and service workers too; kept per tab in storage.session until the tab goes to
//      another page;
//   2. a scan of the page and its frames when the list opens (scanPageMedia);
//   3. on demand, a deep search: the tab is reloaded with mediaSearchHook put in at the start, which reads every answer the
//      page gets for media URLs (players that hide theirs in JSON, base64...), or records what a player feeds MediaSource.
// A plain download goes to the browser's downloads; one with several connections, a speed limit, or of a stream goes to the
// download manager page (download.js). Servers that want to see the page as Referer get it (a declarativeNetRequest session
// rule for the extension's own requests only).

import { LIMITS, KEY, foundMediaKey, downloadJobKey, DOWNLOAD_PAGE } from './constants.js';
import {
  classify, sizeFromHeaders, headerValue, googleVideo, mediaKey, mediaName, mergeMedia, wholeFileUrl, isStream, kindOfFormat, extensionOf,
  safeFileName, safeFolder, qualityOf, MEDIA_URL_PATTERN, MEDIA_KINDS,
} from './media-files.js';
import { parseM3u8, parseMpd, isM3u8, isMpd, estimatedSize } from './streams.js';
import { scanPageMedia, mediaSearchHook, mediaRecorderAction } from './media-scan.js';
import { EXTENSION_ORIGIN } from './browser.js';

const found = new Map();     // tabId -> { page, items: Map(key -> item) }
const loading = new Map();   // tabId -> the promise of its found media read from storage.session
const probed = new Map();    // tabId -> Map(key -> what a server said of the file)
const recordings = new Map(); // tabId -> { tracks, bytes, seconds }
let searches = null;         // tabId -> { origin, record }: deep search on (KEY.MEDIA_SEARCH)
const saveTimers = new Map();
const NAVIGATION_GRACE_MILLISECONDS = 3000;
const CONFLICTS = ['uniquify', 'overwrite'];

const pageOf = (url) => String(url || '').split('#')[0];
const originOf = (url) => { try { return new URL(url).origin; } catch { return ''; } };
const hostOf = (url) => { try { return new URL(url).hostname; } catch { return ''; } };
const isWebUrl = (url) => typeof url === 'string' && /^https?:\/\//i.test(url) && url.length <= 8192;
const isDownloadable = (url) => isWebUrl(url) || (typeof url === 'string' && url.startsWith('data:') && url.length <= 65536);

// ------------------------------------------------------------------------------------------------- found media, per tab
function tabMedia(tabId) {
  if (found.has(tabId)) return Promise.resolve(found.get(tabId));
  if (!loading.has(tabId)) {
    loading.set(tabId, chrome.storage.session.get(foundMediaKey(tabId)).then((stored) => {
      const saved = stored[foundMediaKey(tabId)];
      const entry = found.get(tabId) || { page: saved && typeof saved.page === 'string' ? saved.page : '', items: new Map() };
      if (saved && Array.isArray(saved.items)) for (const item of saved.items) if (item && item.key && !entry.items.has(item.key)) entry.items.set(item.key, item);
      found.set(tabId, entry);
      loading.delete(tabId);
      return entry;
    }, () => { loading.delete(tabId); const entry = { page: '', items: new Map() }; found.set(tabId, entry); return entry; }));
  }
  return loading.get(tabId);
}

function saveSoon(tabId) {
  clearTimeout(saveTimers.get(tabId));
  saveTimers.set(tabId, setTimeout(() => {
    saveTimers.delete(tabId);
    const entry = found.get(tabId);
    if (!entry) return;
    chrome.storage.session.set({ [foundMediaKey(tabId)]: { page: entry.page, items: [...entry.items.values()] } }).catch(() => {});
  }, 1000));
}

/** Items added to a tab's list (merged with what it has), the oldest pictures leaving first when it is full. */
async function addFound(tabId, items) {
  if (!items.length) return;
  const entry = await tabMedia(tabId);
  for (const item of items) entry.items.set(item.key, mergeMedia(entry.items.get(item.key), item));
  while (entry.items.size > LIMITS.FOUND_MEDIA_MAX) {
    const oldest = [...entry.items.values()].find((item) => item.kind === 'image') || entry.items.values().next().value;
    entry.items.delete(oldest.key);
  }
  saveSoon(tabId);
}

/** A response as a found item, or null (not media, a piece of a stream, a picture too small to matter). */
export function responseItem(details) {
  const status = details.statusCode;
  if (!(details.tabId >= 0) || !(status >= 200 && status < 300) || !isWebUrl(details.url) || details.method === 'POST') return null;
  const headers = details.responseHeaders || [];
  const now = Date.now();
  const youtube = googleVideo(details.url);
  if (youtube) {
    if (youtube.skip) return null;
    const kind = youtube.audioOnly ? 'audio' : 'video';
    return {
      key: youtube.key, url: youtube.url, kind, format: youtube.format, size: youtube.size, duration: youtube.duration, height: youtube.height, bitrate: youtube.bitrate,
      quality: qualityOf({ kind, height: youtube.height, bitrate: youtube.bitrate }), videoOnly: youtube.videoOnly, audioOnly: youtube.audioOnly, sources: ['network'], found: now,
    };
  }
  const mime = headerValue(headers, 'content-type');
  const size = sizeFromHeaders(headers);
  const type = classify({ url: details.url, mime, status, size });
  if (!type) return null;
  if (type.kind === 'image' && (details.type === 'main_frame' ? false : size < LIMITS.FOUND_IMAGE_MIN_BYTES)) return null;
  const disposition = headerValue(headers, 'content-disposition');
  const url = wholeFileUrl(details.url);
  return { key: mediaKey(url), url, kind: type.kind, format: type.format, size: isStream(type.format) ? 0 : size, mime: mime.split(';')[0].trim(), ...(disposition ? { disposition } : {}), sources: ['network'], found: now };
}

/** webRequest.onResponseStarted: keeps what is media; a tab's new page (its main_frame) starts its list again. */
export function noteMediaResponse(details) {
  if (!(details.tabId >= 0)) return;
  if (details.type === 'main_frame') {
    const entry = found.get(details.tabId);
    if (entry) { entry.items.clear(); entry.page = pageOf(details.url); }
    probed.delete(details.tabId);
    recordings.delete(details.tabId);
    tabMedia(details.tabId).then((loaded) => { loaded.page = pageOf(details.url); loaded.items.clear(); saveSoon(details.tabId); }).catch(() => {});
  }
  const item = responseItem(details);
  if (item) addFound(details.tabId, [item]).catch(() => {});
}

/** A tab's address changed without loading a page (a single-page site): what was found before the change goes. */
export async function mediaPageChanged(tabId, url) {
  const entry = await tabMedia(tabId);
  if (entry.page === pageOf(url)) return;
  const since = Date.now() - NAVIGATION_GRACE_MILLISECONDS;
  for (const [key, item] of entry.items) if (!(item.found >= since)) entry.items.delete(key);
  entry.page = pageOf(url);
  probed.delete(tabId);
  saveSoon(tabId);
}

export function forgetTabMedia(tabId) {
  found.delete(tabId);
  probed.delete(tabId);
  recordings.delete(tabId);
  clearTimeout(saveTimers.get(tabId));
  saveTimers.delete(tabId);
  chrome.storage.session.remove(foundMediaKey(tabId)).catch(() => {});
  readSearches().then(() => { if (searches.delete(tabId)) writeSearches(); }).catch(() => {});
}

// ------------------------------------------------------------------------------------------------- what the list shows
/** A scanned frame's find as an item, or null. The page is untrusted: everything is checked. */
function pageItem(raw, frameId, pageTitle) {
  if (!raw || typeof raw !== 'object' || typeof raw.url !== 'string') return null;
  const url = raw.url;
  const text = (value, max = 200) => (typeof value === 'string' ? value.slice(0, max) : '');
  const number = (value) => (Number.isFinite(value) && value > 0 ? value : 0);
  const thumbnail = typeof raw.thumbnail === 'string' && (isWebUrl(raw.thumbnail) || (raw.thumbnail.startsWith('data:image/') && raw.thumbnail.length <= 65536)) ? raw.thumbnail : '';
  const base = {
    duration: number(raw.duration), width: number(raw.width), height: number(raw.height), size: number(raw.size), bitrate: number(raw.bitrate),
    ...(thumbnail ? { thumbnail } : {}), ...(text(raw.title) ? { title: text(raw.title) } : {}), ...(raw.videoOnly === true ? { videoOnly: true } : {}),
    ...(raw.audioOnly === true ? { audioOnly: true } : {}), ...(raw.live === true ? { live: true } : {}), sources: ['page'], frameId,
  };
  const hint = MEDIA_KINDS.includes(raw.kind) ? raw.kind : null;
  if (url.startsWith('blob:')) {
    if (raw.recordable !== true || (hint !== 'video' && hint !== 'audio') || url.length > 300) return null;
    return { ...base, key: `blob:${frameId}:${url}`, url, kind: hint, format: 'mse', recordable: true, name: safeFileName(text(raw.title) || pageTitle) || 'media' };
  }
  if (!isDownloadable(url)) return null;
  const mime = text(raw.mime, 100);
  let type = classify({ url, mime, size: base.size });
  const dataImage = /^data:image\/(\w+)/.exec(url);
  if (!type && hint === 'image') type = { kind: 'image', format: dataImage ? dataImage[1].replace('jpeg', 'jpg') : extensionOf(url) || 'jpg' };
  if (!type && hint === 'subtitle') type = { kind: 'subtitle', format: extensionOf(url) || 'vtt' };
  if (!type) return null;
  const quality = text(raw.quality, 20) || qualityOf({ kind: type.kind, height: base.height, bitrate: base.bitrate });
  const name = text(raw.name, 120);
  return { ...base, key: mediaKey(url), url: url.startsWith('data:') ? url : wholeFileUrl(url), kind: type.kind, format: type.format, ...(mime ? { mime } : {}), ...(quality ? { quality } : {}), ...(name ? { label: name } : {}) };
}

/**
 * What the Downloads list shows for a tab: { ok, items, title, url, blocked, search: { deep, record }, recording }. `scan`: the page is
 * scanned too (else only what its requests loaded: the header's count).
 */
export async function findMedia(tabId, { scan = true } = {}) {
  const tab = await chrome.tabs.get(tabId);
  const entry = await tabMedia(tabId);
  if (entry.page !== pageOf(tab.url) && entry.items.size && !entry.page) entry.page = pageOf(tab.url);
  const items = new Map();
  for (const item of entry.items.values()) items.set(item.key, { ...item });
  let blocked = false, image = '';
  if (scan) {
    try {
      const results = await withTimeout(chrome.scripting.executeScript({ target: { tabId, allFrames: true }, world: 'MAIN', func: scanPageMedia, args: [MEDIA_URL_PATTERN] }), LIMITS.MEDIA_SCAN_MILLISECONDS);
      for (const result of results || []) {
        const frame = result && result.result;
        if (!frame || !Array.isArray(frame.items)) continue;
        if (result.frameId === 0 && typeof frame.image === 'string' && isWebUrl(frame.image)) image = frame.image;
        for (const raw of frame.items.slice(0, 600)) {
          const item = pageItem(raw, Number.isInteger(result.frameId) ? result.frameId : 0, tab.title || '');
          if (item) items.set(item.key, mergeMedia(items.get(item.key), item));
        }
      }
    } catch { blocked = true; }
  }
  const known = probed.get(tabId) || new Map();
  const list = [...items.values()].slice(0, 800).map((item) => {
    const merged = known.has(item.key) ? { ...item, ...known.get(item.key) } : item;
    if (!merged.thumbnail && image && (merged.kind === 'video' || merged.kind === 'audio') && (isStream(merged.format) || merged.sources.includes('network'))) merged.thumbnail = image;
    if (merged.format !== 'mse') merged.name = mediaName({ url: merged.url, disposition: merged.disposition, title: merged.title || merged.label || tab.title || '' });
    if (!merged.quality) merged.quality = qualityOf(merged);
    return merged;
  });
  await readSearches();
  const search = searches.get(tabId);
  return {
    ok: true, items: list, title: tab.title || '', url: tab.url || '', blocked,
    search: { deep: !!search, record: !!(search && search.record) }, recording: recordings.get(tabId) || null,
  };
}

function withTimeout(promise, milliseconds) {
  let timer;
  return Promise.race([promise, new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error('timed out')), milliseconds); })]).finally(() => clearTimeout(timer));
}

// ------------------------------------------------------------------------------------------- asking servers about files
/**
 * What servers say of these files: [{ key, size, mime, format?, estimated?, duration?, live?, protected?, variants? }]. A stream's
 * playlist is read for its qualities, length and about how large each is; a file is asked with HEAD (or the first byte).
 */
export async function probeMedia(tabId, requests) {
  const tab = await chrome.tabs.get(tabId);
  const wanted = (Array.isArray(requests) ? requests : []).filter((request) => request && typeof request.key === 'string' && isWebUrl(request.url)).slice(0, LIMITS.MEDIA_PROBE_MAX);
  await useReferer(wanted.map((request) => request.url), tab.url);
  const results = [];
  let next = 0;
  const worker = async () => {
    while (next < wanted.length) {
      const request = wanted[next++];
      try {
        const result = isStream(request.format) || /\.(m3u8|mpd)(\?|$)/i.test(request.url) ? await probeStream(request.url) : await probeFile(request.url);
        if (result) results.push({ key: request.key, ...result });
      } catch {}
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  const known = probed.get(tabId) || new Map();
  for (const result of results) known.set(result.key, { ...result, key: undefined });
  probed.set(tabId, known);
  const entry = await tabMedia(tabId);
  for (const result of results) if (entry.items.has(result.key)) entry.items.set(result.key, { ...entry.items.get(result.key), ...withoutKey(result) });
  if (results.length) saveSoon(tabId);
  return results;
}
const withoutKey = ({ key, ...rest }) => rest;

async function timedFetch(url, init = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LIMITS.MEDIA_PROBE_MILLISECONDS);
  try { return await fetch(url, { credentials: 'include', cache: 'no-store', ...init, signal: controller.signal }); }
  finally { clearTimeout(timer); }
}

async function probeFile(url) {
  let response = await timedFetch(url, { method: 'HEAD' }).catch(() => null);
  let size = response && response.ok ? sizeFromHeaders(response.headers) : 0;
  if (!size) {
    response = await timedFetch(url, { headers: { Range: 'bytes=0-0' } }).catch(() => null);
    if (response && response.ok) size = sizeFromHeaders(response.headers);
    try { if (response && response.body) response.body.cancel(); } catch {}
  }
  if (!response || !response.ok) return null;
  const mime = (response.headers.get('content-type') || '').split(';')[0].trim();
  const type = classify({ url, mime, status: 206 });
  const disposition = response.headers.get('content-disposition') || '';
  return { size, ...(mime ? { mime } : {}), ...(type ? { format: type.format, kind: type.kind } : {}), ...(disposition ? { disposition } : {}), estimated: false };
}

async function probeStream(url) {
  const response = await timedFetch(url);
  if (!response.ok) return null;
  const text = (await response.text()).slice(0, 4_000_000);
  if (isM3u8(text)) {
    let playlist = parseM3u8(text, url);
    let variants = [];
    if (playlist.type === 'master') {
      variants = playlist.variants.map((variant) => ({ height: variant.height, width: variant.width, bandwidth: variant.bandwidth }));
      const best = playlist.variants[0];
      if (!best) return null;
      const media = await timedFetch(best.url);
      if (!media.ok) return null;
      playlist = parseM3u8(await media.text(), best.url);
    }
    const duration = playlist.live ? 0 : playlist.duration;
    const bandwidth = variants.length ? variants[0].bandwidth : 0;
    return {
      format: 'hls', duration, live: playlist.live, protected: playlist.protected, estimated: true, size: estimatedSize(bandwidth, duration),
      variants: variants.map((variant) => ({ ...variant, size: estimatedSize(variant.bandwidth, duration) })), height: variants.length ? variants[0].height : 0,
      width: variants.length ? variants[0].width : 0,
    };
  }
  if (isMpd(text)) {
    const manifest = parseMpd(text, url);
    const audio = manifest.representations.filter((representation) => representation.kind === 'audio').reduce((best, representation) => Math.max(best, representation.bandwidth), 0);
    const videos = manifest.representations.filter((representation) => representation.kind === 'video');
    const duration = manifest.live ? 0 : manifest.duration;
    const variants = videos.map((video) => ({ height: video.height, width: video.width, bandwidth: video.bandwidth, size: estimatedSize(video.bandwidth + audio, duration) }));
    return {
      format: 'dash', duration, live: manifest.live, protected: manifest.protected, estimated: true, size: variants.length ? variants[0].size : estimatedSize(audio, duration),
      variants, height: variants.length ? variants[0].height : 0, width: variants.length ? variants[0].width : 0, ...(videos.length ? {} : { kind: 'audio' }),
    };
  }
  return null;
}

// ------------------------------------------------------------------------------------------------------------ Referer
const ruleIdOf = (host) => {
  let hash = 0;
  for (const character of host) hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  return 1_000_000 + (hash % 400_000) * 2; // (two rules a host: the extension's pages, and its worker and downloads)
};

/** The page as Referer for the extension's own requests to these files' servers (many refuse files to other sites). */
export async function useReferer(urls, referer) {
  if (!chrome.declarativeNetRequest || !isWebUrl(referer)) return;
  const hosts = [...new Set(urls.map(hostOf).filter(Boolean))].slice(0, 50);
  if (!hosts.length) return;
  const action = { type: 'modifyHeaders', requestHeaders: [{ header: 'referer', operation: 'set', value: referer }] };
  const resourceTypes = ['xmlhttprequest', 'media', 'other', 'image'];
  const extensionHost = EXTENSION_ORIGIN.replace(/^[a-z-]+:\/\//, '');
  const rules = hosts.flatMap((host) => [
    { id: ruleIdOf(host), priority: 1, action, condition: { requestDomains: [host], initiatorDomains: [extensionHost], resourceTypes } },
    { id: ruleIdOf(host) + 1, priority: 1, action, condition: { requestDomains: [host], tabIds: [-1], resourceTypes } },
  ]);
  try { await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: rules.map((rule) => rule.id), addRules: rules }); } catch {}
}

// ---------------------------------------------------------------------------------------------------------- downloads
/** The advanced options, checked (anything wrong is its default). */
export function downloadOptions(options = {}) {
  const number = (value, min, max, fallback) => (Number.isFinite(Number(value)) ? Math.max(min, Math.min(max, Math.round(Number(value)))) : fallback);
  return {
    folder: safeFolder(options.folder),
    conflict: CONFLICTS.includes(options.conflict) ? options.conflict : 'uniquify',
    saveAs: options.saveAs === true,
    connections: number(options.connections, 1, 16, 1),
    speedLimit: number(options.speedLimit, 0, 1e10, 0),
    retries: number(options.retries, 0, 10, 3),
    showWhenDone: options.showWhenDone === true,
    audio: options.audio !== false,
    referer: isWebUrl(options.referer) ? options.referer : '',
  };
}

/**
 * Downloads files: [{ url, name, extension, format, kind, variant? }] with the advanced options. Plain ones go to the browser's
 * downloads at once; with several connections or a speed limit, and streams, to the download manager page. Answers
 * { ok, direct, managed, failed }.
 */
export async function downloadMedia(tabId, files, rawOptions) {
  const tab = await chrome.tabs.get(tabId);
  const options = downloadOptions(rawOptions);
  const referer = options.referer || (isWebUrl(tab.url) ? tab.url : '');
  const list = (Array.isArray(files) ? files : []).filter((file) => file && isDownloadable(file.url) && typeof file.name === 'string').slice(0, LIMITS.MEDIA_DOWNLOAD_MAX);
  const plain = (file) => !isStream(file.format) && options.connections <= 1 && !options.speedLimit;
  await useReferer(list.map((file) => file.url), referer);
  let direct = 0, managed = 0, failed = 0;
  const shown = [];
  const jobs = {};
  for (const file of list) {
    const name = safeFileName(file.name) || 'media';
    const extension = String(file.extension || '').replace(/[^a-z0-9]/gi, '').slice(0, 5).toLowerCase();
    const fileName = extension ? `${name}.${extension}` : name;
    if (plain(file)) {
      try {
        const id = await chrome.downloads.download({ url: file.url, filename: options.folder ? `${options.folder}/${fileName}` : fileName, conflictAction: options.conflict, saveAs: options.saveAs });
        direct++;
        if (options.showWhenDone && Number.isInteger(id)) shown.push(id);
      } catch { failed++; }
    } else {
      const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
      const variant = file.variant && typeof file.variant === 'object' ? { height: Number(file.variant.height) || 0, bandwidth: Number(file.variant.bandwidth) || 0 } : null;
      jobs[downloadJobKey(id)] = {
        id, url: file.url, name, extension: extension || 'mp4', format: String(file.format || '').slice(0, 8), kind: kindOfFormat(file.format) || (MEDIA_KINDS.includes(file.kind) ? file.kind : 'video'),
        size: Number(file.size) > 0 ? Number(file.size) : 0, variant, ...options, referer, created: Date.now(),
      };
      managed++;
    }
  }
  if (shown.length) {
    const stored = await chrome.storage.session.get(KEY.DOWNLOAD_SHOW).catch(() => ({}));
    await chrome.storage.session.set({ [KEY.DOWNLOAD_SHOW]: [...(stored[KEY.DOWNLOAD_SHOW] || []), ...shown].slice(-200) }).catch(() => {});
  }
  if (managed) {
    await chrome.storage.session.set(jobs);
    await openDownloadPage(tab);
  }
  return { ok: !failed, direct, managed, failed };
}

/** The download manager page: the one open already, else a new tab next to the page, in the background. */
async function openDownloadPage(tab) {
  const url = chrome.runtime.getURL(DOWNLOAD_PAGE);
  const open = await chrome.tabs.query({ url }).catch(() => []);
  if (open.length) return open[0];
  return chrome.tabs.create({ url, windowId: tab.windowId, index: tab.index + 1, active: false, openerTabId: tab.id });
}

/** downloads.onChanged: a finished download that was asked to be shown in its folder is. */
export async function downloadChanged(delta) {
  if (!delta || !delta.state || delta.state.current !== 'complete') return;
  const stored = await chrome.storage.session.get(KEY.DOWNLOAD_SHOW).catch(() => ({}));
  const waiting = stored[KEY.DOWNLOAD_SHOW] || [];
  if (!waiting.includes(delta.id)) return;
  await chrome.storage.session.set({ [KEY.DOWNLOAD_SHOW]: waiting.filter((id) => id !== delta.id) }).catch(() => {});
  try { chrome.downloads.show(delta.id); } catch {}
}

// -------------------------------------------------------------------------------------------- deep search and recording
async function readSearches() {
  if (searches) return searches;
  const stored = await chrome.storage.session.get(KEY.MEDIA_SEARCH).catch(() => ({}));
  if (!searches) {
    searches = new Map();
    for (const [id, value] of Object.entries(stored[KEY.MEDIA_SEARCH] || {})) if (value && typeof value.origin === 'string') searches.set(Number(id), { origin: value.origin, record: !!value.record });
  }
  return searches;
}
function writeSearches() {
  return chrome.storage.session.set({ [KEY.MEDIA_SEARCH]: Object.fromEntries(searches) }).catch(() => {});
}

/** Deep search (and recording, with `record`) on for a tab: it reloads with the hook in it. `action` 'stop' turns both off. */
export async function setMediaSearch(tabId, action) {
  await readSearches();
  const tab = await chrome.tabs.get(tabId);
  if (action === 'stop') {
    searches.delete(tabId);
    await writeSearches();
    return { ok: true };
  }
  if (!isWebUrl(tab.url)) return { ok: false };
  searches.set(tabId, { origin: originOf(tab.url), record: action === 'record' });
  await writeSearches();
  await chrome.tabs.reload(tabId);
  return { ok: true };
}

/** tabs.onUpdated, a page starting to load: a tab with deep search on gets its hook (until it leaves the site). */
export async function mediaTabLoading(tabId, url) {
  await readSearches();
  const search = searches.get(tabId);
  if (!search) return;
  if (url && originOf(url) !== search.origin) { searches.delete(tabId); writeSearches(); return; }
  try {
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true }, world: 'MAIN', injectImmediately: true, func: mediaSearchHook, args: [{ urlPattern: MEDIA_URL_PATTERN, record: search.record }],
    });
  } catch {}
}

/** What a page's deep search found (media-relay.js): only for a tab with deep search on, checked. */
export async function noteFoundReport(tabId, frameId, text) {
  if (typeof text !== 'string' || text.length > LIMITS.MEDIA_REPORT_MAX) return;
  await readSearches();
  const search = searches.get(tabId);
  if (!search) return;
  let report;
  try { report = JSON.parse(text); } catch { return; }
  if (!report || typeof report !== 'object') return;
  if (Object.hasOwn(report, 'recording')) {
    const state = report.recording;
    if (state && typeof state === 'object') {
      recordings.set(tabId, { tracks: Math.max(0, Math.min(16, Number(state.tracks) || 0)), bytes: Math.max(0, Number(state.bytes) || 0), seconds: Math.max(0, Number(state.seconds) || 0) });
    } else {
      recordings.delete(tabId);
      if (search.record) { search.record = false; writeSearches(); }
    }
    return;
  }
  const now = Date.now();
  const items = [];
  const add = (url, format) => {
    if (!isWebUrl(url)) return;
    const youtube = googleVideo(url);
    if (youtube) return;
    const type = format ? { kind: 'video', format } : classify({ url });
    if (!type || type.kind === 'image') return;
    const whole = wholeFileUrl(url);
    items.push({ key: mediaKey(whole), url: whole, kind: type.kind, format: type.format, size: 0, sources: ['deep'], found: now, frameId });
  };
  if (Array.isArray(report.urls)) report.urls.slice(0, 200).forEach((url) => add(url, ''));
  if (report.streams && typeof report.streams === 'object') {
    for (const [url, format] of Object.entries(report.streams).slice(0, 50)) if (format === 'hls' || format === 'dash') add(url, format);
  }
  await addFound(tabId, items);
}

/** The switcher's buttons for a recording: 'save', 'stop', or 'speed' with a playback rate. */
export async function recorderAction(tabId, action, value) {
  if (!['save', 'stop', 'speed'].includes(action)) return { ok: false };
  const rate = Math.max(0.25, Math.min(16, Number(value) || 1));
  try {
    await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, world: 'MAIN', func: mediaRecorderAction, args: [action, rate] });
  } catch { return { ok: false }; }
  if (action !== 'speed') {
    recordings.delete(tabId);
    await readSearches();
    const search = searches.get(tabId);
    if (search && search.record) { search.record = false; await writeSearches(); }
  }
  return { ok: true };
}

/** The switcher's MESSAGE.MEDIA_FILES: { action, tabId, ... } -> its answer. */
export function mediaFilesAction(message) {
  const tabId = message.tabId;
  if (!Number.isInteger(tabId) || tabId < 0) return Promise.resolve({ ok: false });
  switch (message.action) {
    case 'find': return findMedia(tabId, { scan: message.scan !== false });
    case 'probe': return probeMedia(tabId, message.items).then((results) => ({ ok: true, results }));
    case 'download': return downloadMedia(tabId, message.items, message.options);
    case 'search': return setMediaSearch(tabId, message.mode);
    case 'recorder': return recorderAction(tabId, message.mode, message.value);
    default: return Promise.resolve({ ok: false });
  }
}
/** For the tests: everything kept in memory forgotten (a worker starting again). */
export function forgetAllMedia() {
  found.clear(); loading.clear(); probed.clear(); recordings.clear(); searches = null;
  for (const timer of saveTimers.values()) clearTimeout(timer);
  saveTimers.clear();
}
