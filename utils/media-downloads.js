// The media downloader's background half: what each tab's requests were seen to load, the page scans, the sizes asked of
// servers, the downloads, and the deep search and recording put in pages (utils/media-scan.js).
//
// Found four ways, as the open-source downloaders do:
//   1. every response a tab gets (webRequest.onResponseStarted), sorted out by its headers (utils/media-files.js): what plays
//      from hidden players, CSS, workers and service workers too; kept per tab in storage.session until the tab goes to
//      another page;
//   2. a scan of the page and its frames when the list opens (scanPageMedia);
//   3. on demand, a deep search: the tab is reloaded with mediaSearchHook put in at the start, which reads every answer the
//      page gets for media URLs (players that hide theirs in JSON, base64...), or records what a player feeds MediaSource.
//   4. the sites' own APIs (utils/media-sites.js): every quality YouTube, Vimeo, VK, SoundCloud... have for what the page
//      shows, as yt-dlp's extractors read them.
// A plain download goes to the browser's downloads; one with several connections, a speed limit, of a stream, of separate
// picture and sound, converted, cut or zipped goes to the download manager page (download.js). Servers that want to see the
// page as Referer (or an Origin) get it (a declarativeNetRequest session rule for the extension's own requests only).

import { LIMITS, KEY, foundMediaKey, downloadJobKey, DOWNLOAD_PAGE } from './constants.js';
import {
  classify, sizeFromHeaders, headerValue, googleVideo, mediaKey, mediaName, mergeMedia, wholeFileUrl, isStream, kindOfFormat, extensionOf,
  safeFileName, safeFolder, qualityOf, MEDIA_URL_PATTERN, MEDIA_KINDS, extensionFor, bestMedia, canConvert, isAdMedia, zipName,
} from './media-files.js';
import { parseM3u8, parseMpd, isM3u8, isMpd, estimatedSize, keySystemOf, drmSystems } from './streams.js';
import { readStreamTracks, readSubtitleTrack, pickTracks, recordingTracks } from './stream-tracks.js';
import { convertSubtitles } from './subtitles.js';
import { startRecording, recordAction } from './recordings.js';
import { downloadNamed, folderedName } from './download-names.js';
import { scanPageMedia, mediaSearchHook, mediaRecorderAction } from './media-scan.js';
import { scanPageResources } from './resource-scan.js';
import { siteDomain, collectLinks, collectSvgs, discoverIcons, manifestIcons, archiveFromProbe, RESOURCE_KINDS } from './page-resources.js';
import { SITES, MUSIC_PAGE, siteTargets, resolveSite, pickSiteItem } from './media-sites.js';
import { resolveMatch } from './music.js';
import { EXTENSION_ORIGIN, IS_FIREFOX, opensOutsidePrivate } from './browser.js';
import { startDownload } from './download-center.js';
import { planAction } from './download-planner.js';

const found = new Map();     // tabId -> { page, items: Map(key -> item) }
const loading = new Map();   // tabId -> the promise of its found media read from storage.session
const probed = new Map();    // tabId -> Map(key -> what a server said of the file)
const recordings = new Map(); // tabId -> { tracks, bytes, seconds }
const protectedSites = new Map(); // tabId -> Set of the providers whose media on the page is DRM-only
const pageMedia = new Map(); // tabId -> { keySystems: Set, cues: Map(id -> { language, label, kind, text }) } (media-hook.js)
const asking = new Map();    // tabId -> how many sites are still being asked about its page
let searches = null;         // tabId -> { origin, record }: deep search on (KEY.MEDIA_SEARCH)
let downloaded = null;       // the keys of the rows downloaded (KEY.DOWNLOADED)
const saveTimers = new Map();
const hostTurns = new Map(); // host -> the promise of the last request to it that needed headers (one rule a host at a time)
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

/** Items added to a tab's list (merged with what it has; a site's row replaces its older self), the oldest pictures leaving first when it is full. */
async function addFound(tabId, items) {
  items = items.filter((item) => !isAdMedia(item.url));
  if (!items.length) return;
  const entry = await tabMedia(tabId);
  for (const item of items) entry.items.set(item.key, isSiteRow(item) ? item : mergeMedia(entry.items.get(item.key), item));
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
    protectedSites.delete(details.tabId);
    pageMedia.delete(details.tabId);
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
  protectedSites.delete(tabId);
  pageMedia.delete(tabId);
  saveSoon(tabId);
}

export function forgetTabMedia(tabId) {
  found.delete(tabId);
  probed.delete(tabId);
  recordings.delete(tabId);
  protectedSites.delete(tabId);
  pageMedia.delete(tabId);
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
  if (!isDownloadable(url) || isAdMedia(url)) return null;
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
 * What the Downloads list shows for a tab: { ok, items, title, url, blocked, music, pending, protected, search: { deep, record },
 * recording }. `scan`: the page is scanned and the sites' APIs asked too (else only what was found already: the header's
 * count). `pending`: the sites still being asked after SITE_WAIT_MILLISECONDS (ask again for what they add).
 */
export async function findMedia(tabId, { scan = true } = {}) {
  const tab = await chrome.tabs.get(tabId);
  const entry = await tabMedia(tabId);
  if (entry.page !== pageOf(tab.url) && entry.items.size && !entry.page) entry.page = pageOf(tab.url);
  const scanned = new Map();
  let blocked = false, image = '';
  if (scan) {
    const [results, hints] = await Promise.all([
      withTimeout(chrome.scripting.executeScript({ target: { tabId, allFrames: true }, world: 'MAIN', func: scanPageMedia, args: [MEDIA_URL_PATTERN] }), LIMITS.MEDIA_SCAN_MILLISECONDS)
        .catch(() => { blocked = true; return []; }),
      pageHints(tabId),
    ]);
    const frames = [];
    for (const result of results || []) {
      const frame = result && result.result;
      if (!frame || !Array.isArray(frame.items)) continue;
      const frameId = Number.isInteger(result.frameId) ? result.frameId : 0;
      if (isWebUrl(frame.url)) frames.push({ frameId, url: frame.url });
      if (frameId === 0 && typeof frame.image === 'string' && isWebUrl(frame.image)) image = frame.image;
      for (const raw of frame.items.slice(0, 600)) {
        const item = pageItem(raw, frameId, tab.title || '');
        if (item) scanned.set(item.key, mergeMedia(scanned.get(item.key), item));
      }
    }
    await askSites(tab, frames, hints.map((hint) => ({ ...hint, frameUrl: (frames.find((frame) => frame.frameId === hint.frameId) || {}).url || '' })));
  }
  const items = new Map();
  for (const item of entry.items.values()) items.set(item.key, { ...item });
  for (const item of scanned.values()) items.set(item.key, mergeMedia(items.get(item.key), item));
  for (const item of cueItems(tabId)) items.set(item.key, item);
  const known = probed.get(tabId) || new Map();
  await readDownloaded();
  const list = withoutSiteDuplicates([...items.values()]).slice(0, 800).map((item) => {
    const merged = known.has(item.key) ? { ...item, ...known.get(item.key) } : item;
    if (!merged.thumbnail && image && (merged.kind === 'video' || merged.kind === 'audio') && (isStream(merged.format) || merged.sources.includes('network'))) merged.thumbnail = image;
    return listed(merged, tab.title || '');
  });
  await readSearches();
  const search = searches.get(tabId);
  return {
    ok: true, items: list, title: tab.title || '', url: tab.url || '', blocked, music: MUSIC_PAGE.test(tab.url || ''), pending: asking.get(tabId) || 0,
    protected: [...(protectedSites.get(tabId) || [])], search: { deep: !!search, record: !!(search && search.record) }, recording: recordings.get(tabId) || null,
    keySystems: drmSystems([...((pageMedia.get(tabId) || {}).keySystems || [])]),
  };
}

// --------------------------------------------------------------------- what the page's own player tells (media-hook.js)
const CUE_TRACKS_MAX = 20;
const CUE_TEXT_MAX = LIMITS.MEDIA_REPORT_MAX;
/**
 * What media-hook.js saw in a page's own world (media-relay.js passes it on): { drm: [key systems] } the copy protection its
 * player asked the browser for (EME), { cues: [{ id, language, label, kind, text (WebVTT) }] } the subtitles a video showed.
 * The page can say anything: it only changes what the list shows for its own tab, and everything is checked.
 */
export async function notePageMedia(tabId, frameId, text) {
  if (typeof text !== 'string' || text.length > LIMITS.MEDIA_REPORT_MAX) return;
  let report;
  try { report = JSON.parse(text); } catch { return; }
  if (!report || typeof report !== 'object') return;
  if (!pageMedia.has(tabId)) pageMedia.set(tabId, { keySystems: new Set(), cues: new Map() });
  const entry = pageMedia.get(tabId);
  if (Array.isArray(report.drm)) {
    for (const name of report.drm.slice(0, 10)) {
      const system = name === 'cenc' ? 'cenc' : typeof name === 'string' ? keySystemOf(name.slice(0, 100)) : '';
      if (system) entry.keySystems.add(system);
    }
  }
  if (Array.isArray(report.cues)) {
    const label = (value, max = 100) => (typeof value === 'string' ? value.slice(0, max) : '');
    for (const track of report.cues.slice(0, CUE_TRACKS_MAX)) {
      if (!track || typeof track.text !== 'string' || !/^WEBVTT/.test(track.text) || track.text.length > CUE_TEXT_MAX) continue;
      const id = `${frameId}:${label(track.id, 40)}`;
      entry.cues.set(id, { language: label(track.language, 20), label: label(track.label), kind: track.kind === 'captions' ? 'captions' : 'subtitles', auto: track.auto === true, text: track.text });
      while (entry.cues.size > CUE_TRACKS_MAX) entry.cues.delete(entry.cues.keys().next().value);
    }
  }
}
// The subtitles a video showed, as rows of the list (WebVTT in a data: address; saved through 'subtitle', by their key).
function cueItems(tabId) {
  const entry = pageMedia.get(tabId);
  if (!entry) return [];
  return [...entry.cues].map(([id, track]) => ({
    key: `cues:${id}`, url: `data:text/vtt;charset=utf-8,${encodeURIComponent(track.text)}`, kind: 'subtitle', format: 'vtt', size: track.text.length,
    language: track.language, label: track.label || track.language, quality: track.language, ...(track.auto ? { automatic: true } : {}), sources: ['page'], found: Date.now(), cues: true,
  }));
}

/** An item as the list shows it: its name, its quality, whether it was downloaded before. */
function listed(item, pageTitle) {
  const shown = { ...item };
  if (isSiteRow(shown)) shown.name = safeFileName(shown.title) || mediaName({ url: shown.url, title: pageTitle });
  else if (shown.format !== 'mse') shown.name = mediaName({ url: shown.url, disposition: shown.disposition, title: shown.title || shown.label || pageTitle });
  if (!shown.quality) shown.quality = qualityOf(shown);
  if (downloaded.has(shown.key)) shown.downloaded = true;
  return shown;
}

const isSiteRow = (item) => (item.sources || []).some((source) => source === 'site' || source === 'playlist' || source === 'link');

/**
 * What the sites' rows make needless: the player's own pieces of a YouTube video (one row a quality instead), the files a site
 * row is, and what the generic player reader found on the servers of a site that has its own reader (Pornhub's player plays
 * links only it may open, and copies of the files its reader lists).
 */
function withoutSiteDuplicates(items) {
  const siteRows = items.filter(isSiteRow);
  if (!siteRows.length) return items;
  const urls = new Set(siteRows.map((item) => wholeFileUrl(item.url)));
  const youtube = siteRows.some((item) => item.provider === 'youtube' && !item.resolve);
  const readServers = new Set(siteRows.filter((item) => item.provider && item.provider !== 'player' && !item.resolve && item.sources.includes('site')).map((item) => siteDomain(item.url)).filter(Boolean));
  return items.filter((item) => (isSiteRow(item) && !(item.provider === 'player' && readServers.has(siteDomain(item.url))))
    || !(isSiteRow(item) || urls.has(item.url) || (youtube && googleVideo(item.url))));
}

/** Every site module's pageHints() run in every frame: [{ provider, ..., frameId }] (checked: the page can answer anything). */
async function pageHints(tabId) {
  const hints = [];
  await Promise.all(SITES.filter((site) => typeof site.pageHints === 'function').map(async (site) => {
    const results = await withTimeout(chrome.scripting.executeScript({ target: { tabId, allFrames: true }, world: 'MAIN', func: site.pageHints }), LIMITS.MEDIA_SCAN_MILLISECONDS).catch(() => []);
    for (const result of results || []) {
      const answer = result && result.result;
      if (!Array.isArray(answer)) continue;
      let size = 0;
      try { size = JSON.stringify(answer).length; } catch { continue; }
      if (size > 100_000) continue;
      for (const hint of answer.slice(0, 50)) {
        if (hint && typeof hint === 'object' && !Array.isArray(hint) && typeof hint.provider === 'string') hints.push({ ...hint, frameId: Number.isInteger(result.frameId) ? result.frameId : 0 });
      }
    }
  }));
  return hints.slice(0, 200);
}

/**
 * Asks the sites about the page (their rows go in the tab's list as they come), waiting SITE_WAIT_MILLISECONDS at most; the
 * ones still being asked then are counted in `asking` (findMedia's `pending`) until they answer.
 */
async function askSites(tab, frames, hints) {
  const targets = siteTargets({ pageUrl: tab.url || '', frameUrls: frames.filter((frame) => frame.frameId !== 0).map((frame) => frame.url), hints });
  if (!targets.length) return;
  const page = pageOf(tab.url);
  const context = { fetch: siteFetch, pageFetch: (url, init) => pageFetch(tab.id, frames, url, init), pageUrl: tab.url };
  asking.set(tab.id, (asking.get(tab.id) || 0) + targets.length);
  const answered = () => {
    const left = (asking.get(tab.id) || 0) - 1;
    if (left > 0) asking.set(tab.id, left); else asking.delete(tab.id);
  };
  const work = targets.map((target) => resolveSite(target, context).then(async (answer) => {
    const entry = await tabMedia(tab.id);
    if (entry.page && entry.page !== page) return;
    if (answer.protected) {
      if (!protectedSites.has(tab.id)) protectedSites.set(tab.id, new Set());
      protectedSites.get(tab.id).add(target.target.provider || target.site.provider || 'site');
    }
    const now = Date.now();
    await addFound(tab.id, answer.items.map((item) => ({ ...item, found: now })));
  }).catch(() => {}).finally(answered));
  await Promise.race([Promise.all(work), new Promise((resolve) => { setTimeout(resolve, LIMITS.SITE_WAIT_MILLISECONDS); })]);
}

function withTimeout(promise, milliseconds) {
  let timer;
  return Promise.race([promise, new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error('timed out')), milliseconds); })]).finally(() => clearTimeout(timer));
}

// --------------------------------------------------------------------------------------------- asking the sites' APIs
/**
 * The worker's fetch for the site modules: their Referer and Origin headers (which fetch can't set) sent through a session
 * rule for the host, one request at a time to a host that needs them; no cookies unless asked.
 */
export async function siteFetch(url, init = {}) {
  if (!isWebUrl(url)) throw new Error('not a web address');
  const { headers = {}, ...rest } = init;
  delete rest.frameUrl;
  delete rest.signal;
  const plain = {};
  let referer = '', origin = '';
  for (const [name, value] of Object.entries(headers instanceof Headers ? Object.fromEntries(headers) : headers)) {
    const lower = name.toLowerCase();
    if (lower === 'referer') referer = String(value);
    else if (lower === 'origin') origin = String(value);
    else plain[name] = value;
  }
  const request = () => timedFetch(url, { credentials: 'omit', ...rest, headers: plain }, LIMITS.SITE_FETCH_MILLISECONDS);
  if (!referer && !origin) return request();
  const host = hostOf(url);
  const previous = hostTurns.get(host) || Promise.resolve();
  let release;
  const turn = previous.then(() => new Promise((resolve) => { release = resolve; }));
  hostTurns.set(host, turn);
  await previous;
  try {
    await useReferer([url], referer, origin);
    return await request();
  } finally {
    release();
    if (hostTurns.get(host) === turn) hostTurns.delete(host);
  }
}

// Runs in the page (a content script's world): the request made with its cookies and as its origin.
function pageRequest(url, init) {
  const pageContent = globalThis.content;
  const request = typeof pageContent === 'object' && pageContent && typeof pageContent.fetch === 'function' ? pageContent.fetch : fetch; // (Firefox: as the page)
  return request(url, { credentials: 'include', ...init }).then(async (response) => {
    const headers = {};
    response.headers.forEach((value, name) => { headers[name.toLowerCase()] = value; });
    return { ok: response.ok, status: response.status, url: response.url, headers, text: (await response.text()).slice(0, 8_000_000) };
  }, () => ({ ok: false, status: 0, url, headers: {}, text: '' }));
}

/** A site module's request made from inside the tab's page (the frame whose address starts with init.frameUrl, else the top one). */
async function pageFetch(tabId, frames, url, init = {}) {
  if (!isWebUrl(url)) throw new Error('not a web address');
  const { frameUrl = '', body, headers = {}, ...rest } = init;
  delete rest.signal;
  const frame = frameUrl ? frames.find((entry) => entry.url === frameUrl) || frames.find((entry) => entry.url.startsWith(frameUrl)) : null;
  const plainHeaders = headers instanceof Headers ? Object.fromEntries(headers) : { ...headers };
  let text = body;
  if (body instanceof URLSearchParams) {
    text = body.toString();
    if (!Object.keys(plainHeaders).some((name) => name.toLowerCase() === 'content-type')) plainHeaders['Content-Type'] = 'application/x-www-form-urlencoded;charset=UTF-8';
  } else if (body != null && typeof body !== 'string') throw new Error('body');
  const results = await withTimeout(chrome.scripting.executeScript({
    target: { tabId, frameIds: [frame ? frame.frameId : 0] }, func: pageRequest, args: [url, { ...rest, headers: plainHeaders, ...(text != null ? { body: text } : {}) }],
  }), LIMITS.SITE_FETCH_MILLISECONDS);
  const answer = results && results[0] && results[0].result;
  if (!answer || typeof answer !== 'object') throw new Error('no answer');
  return { ok: answer.ok === true, status: Number(answer.status) || 0, url: String(answer.url || url), headers: answer.headers && typeof answer.headers === 'object' ? answer.headers : {}, text: String(answer.text || '') };
}

/** A link pasted in the list's search: what a site has there, or the file itself. Its rows join the tab's list. */
export async function lookupMedia(tabId, url) {
  if (!isWebUrl(url)) return { ok: false, items: [] };
  const tab = await chrome.tabs.get(tabId);
  const targets = siteTargets({ pageUrl: url, frameUrls: [], hints: [] });
  const context = { fetch: siteFetch, pageFetch: () => Promise.reject(new Error('no page')), pageUrl: url };
  let items = [];
  let isProtected = false;
  if (targets.length) {
    const answers = await Promise.all(targets.map((target) => resolveSite(target, context)));
    items = answers.flatMap((answer) => answer.items);
    isProtected = answers.some((answer) => answer.protected);
  } else {
    const type = classify({ url });
    const result = type && isStream(type.format) ? await probeStream(url).catch(() => null) : await probeFile(url).catch(() => null);
    const kind = (result && result.kind) || (type && type.kind);
    const format = (result && result.format) || (type && type.format);
    if (kind && format) items = [{ ...(result || {}), key: mediaKey(url), url: wholeFileUrl(url), kind, format }];
  }
  const now = Date.now();
  items = items.map((item) => ({ ...item, sources: item.sources && item.sources.includes('playlist') ? item.sources : ['link'], found: now }));
  await addFound(tabId, items);
  await readDownloaded();
  return { ok: true, items: items.map((item) => listed(item, tab.title || '')), protected: isProtected };
}

/**
 * The download manager's question about a row resolved when it is downloaded (a playlist's video, a track found on YouTube
 * Music): the file of the quality wanted ({ height, audio }), or null.
 */
export async function resolveDownload({ resolve, match, prefer }) {
  if (!resolve && match) {
    const found = await resolveMatch(match, { fetch: siteFetch }).catch(() => null);
    if (!found || !isWebUrl(found.url)) return { ok: false };
    return { ok: true, item: { url: found.url, format: found.format, kind: 'audio', size: Number(found.size) > 0 ? Number(found.size) : 0 } };
  }
  const site = resolve && SITES.find((entry) => entry.provider === resolve.provider);
  if (!site) return { ok: false };
  const answer = await resolveSite({ site, target: { ...resolve } }, { fetch: siteFetch, pageFetch: () => Promise.reject(new Error('no page')), pageUrl: '' });
  const item = pickSiteItem(answer.items, prefer || {});
  if (!item) return { ok: false, protected: answer.protected };
  await useHeaders([item.url, item.audio && item.audio.url], item.headers);
  return { ok: true, item };
}

// ------------------------------------------------------------------------------------------------- downloaded before
async function readDownloaded() {
  if (downloaded) return downloaded;
  const stored = await chrome.storage.local.get(KEY.DOWNLOADED).catch(() => ({}));
  if (!downloaded) downloaded = new Set(Array.isArray(stored[KEY.DOWNLOADED]) ? stored[KEY.DOWNLOADED].filter((key) => typeof key === 'string') : []);
  return downloaded;
}
async function noteDownloaded(keys) {
  await readDownloaded();
  for (const key of keys) if (typeof key === 'string' && key) { downloaded.delete(key); downloaded.add(key.slice(0, 1000)); }
  while (downloaded.size > LIMITS.DOWNLOADED_MAX) downloaded.delete(downloaded.values().next().value);
  await chrome.storage.local.set({ [KEY.DOWNLOADED]: [...downloaded] }).catch(() => {});
}
/** The download history forgotten (the list's "Forget what I downloaded"). */
export async function forgetDownloaded() {
  downloaded = new Set();
  await chrome.storage.local.remove(KEY.DOWNLOADED).catch(() => {});
  return { ok: true };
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
  for (const result of results) known.set(result.key, withoutKey(result));
  probed.set(tabId, known);
  const entry = await tabMedia(tabId);
  for (const result of results) if (entry.items.has(result.key)) entry.items.set(result.key, { ...entry.items.get(result.key), ...withoutKey(result) });
  if (results.length) saveSoon(tabId);
  return results;
}
const withoutKey = ({ key, ...rest }) => rest;

export async function timedFetch(url, init = {}, milliseconds = LIMITS.MEDIA_PROBE_MILLISECONDS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), milliseconds);
  try { return await fetch(url, { credentials: 'include', cache: 'no-store', ...init, signal: controller.signal }); }
  finally { clearTimeout(timer); }
}

export async function probeFile(url) {
  let response = await timedFetch(url, { method: 'HEAD' }).catch(() => null);
  let size = response && response.ok ? sizeFromHeaders(response.headers) : 0;
  // (a HEAD a server refuses or doesn't size: one byte asked for instead; a file it says isn't there is not)
  if (response && (response.status === 404 || response.status === 410)) return null;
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
    const drm = [...(playlist.drm || [])];
    if (playlist.type === 'master') {
      variants = playlist.variants.map((variant) => ({ height: variant.height, width: variant.width, bandwidth: variant.bandwidth }));
      const best = playlist.variants[0];
      if (!best) return null;
      const media = await timedFetch(best.url);
      if (!media.ok) return null;
      playlist = parseM3u8(await media.text(), best.url);
    }
    const systems = drmSystems([...drm, ...playlist.drm]);
    const duration = playlist.live ? 0 : playlist.duration;
    const bandwidth = variants.length ? variants[0].bandwidth : 0;
    return {
      format: 'hls', duration, live: playlist.live, protected: playlist.protected || systems.length > 0, drm: systems, estimated: true, size: estimatedSize(bandwidth, duration),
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
      format: 'dash', duration, live: manifest.live, protected: manifest.protected, drm: manifest.drm, estimated: true, size: variants.length ? variants[0].size : estimatedSize(audio, duration),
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

/**
 * The page as Referer (and an Origin, when a site's API wants one) for the extension's own requests to these files' servers
 * (many refuse files to other sites).
 */
export async function useReferer(urls, referer, origin = '') {
  if (!chrome.declarativeNetRequest) return;
  const requestHeaders = [
    ...(isWebUrl(referer) ? [{ header: 'referer', operation: 'set', value: referer }] : []),
    ...(isWebUrl(origin) ? [{ header: 'origin', operation: 'set', value: originOf(origin) }] : []),
  ];
  const hosts = [...new Set(urls.map(hostOf).filter(Boolean))].slice(0, 50);
  if (!hosts.length || !requestHeaders.length) return;
  const action = { type: 'modifyHeaders', requestHeaders };
  const resourceTypes = ['xmlhttprequest', 'media', 'other', 'image'];
  const extensionHost = EXTENSION_ORIGIN.replace(/^[a-z-]+:\/\//, '');
  const rules = hosts.flatMap((host) => [
    { id: ruleIdOf(host), priority: 1, action, condition: { requestDomains: [host], initiatorDomains: [extensionHost], resourceTypes } },
    { id: ruleIdOf(host) + 1, priority: 1, action, condition: { requestDomains: [host], tabIds: [-1], resourceTypes } },
  ]);
  try { await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: rules.map((rule) => rule.id), addRules: rules }); } catch {}
}

/** A row's own headers (its site's servers want them), else the page as Referer, for its files' servers. */
async function useHeaders(urls, headers, referer = '') {
  const list = urls.filter(isWebUrl);
  if (list.length) await useReferer(list, (headers && headers.Referer) || referer, (headers && headers.Origin) || '');
}

// ---------------------------------------------------------------------------------------------------------- downloads
const QUALITIES = ['best', 'audio', '2160', '1440', '1080', '720', '480', '360'];
const CONVERT_FORMAT = /^[a-z0-9]{2,5}$/;
const START_CHOICES = ['now', 'queue', 'at'];

/** The advanced options, checked (anything wrong is its default). */
export function downloadOptions(options = {}) {
  const number = (value, min, max, fallback) => (Number.isFinite(Number(value)) ? Math.max(min, Math.min(max, Math.round(Number(value)))) : fallback);
  const trim = options.trim && typeof options.trim === 'object' ? { start: number(options.trim.start, 0, 1e7, 0), end: number(options.trim.end, 0, 1e7, 0) } : null;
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
    quality: QUALITIES.includes(String(options.quality)) ? String(options.quality) : 'best',
    convert: CONVERT_FORMAT.test(options.convert || '') ? options.convert : '',
    trim: trim && (trim.start > 0 || trim.end > trim.start) ? trim : null,
    tags: options.tags === true,
    zip: options.zip === true,
    studio: options.studio === true, // (opened in the Media studio once downloaded, not saved)
    images: options.images === true, // (opened together in the batch image tools once all are downloaded, not saved)
    turbo: options.turbo === true, // (a plain file: in turbo, several connections at once: utils/turbo.js)
    start: START_CHOICES.includes(options.start) ? options.start : 'now', // (a plain file: now, when the download queue has room, or at `startAt`)
    startAt: number(options.startAt, 0, 8.64e15, 0),
  };
}

const soundOf = (audio) => (audio && typeof audio === 'object' && isWebUrl(audio.url) && CONVERT_FORMAT.test(audio.format || '') ? { url: audio.url, format: audio.format, size: Number(audio.size) > 0 ? Number(audio.size) : 0 } : null);
const headersOf = (headers) => {
  if (!headers || typeof headers !== 'object') return null;
  const checked = {};
  for (const name of ['Referer', 'Origin']) if (isWebUrl(headers[name])) checked[name] = headers[name];
  return Object.keys(checked).length ? checked : null;
};
const tagsOf = (tags) => {
  if (!tags || typeof tags !== 'object') return null;
  const checked = {};
  for (const name of ['title', 'artist', 'album', 'date']) if (typeof tags[name] === 'string' && tags[name]) checked[name] = tags[name].slice(0, 200);
  if (isWebUrl(tags.cover)) checked.cover = tags.cover;
  return Object.keys(checked).length ? checked : null;
};
const resolveOf = (resolve) => (resolve && typeof resolve === 'object' && typeof resolve.provider === 'string' && typeof resolve.id === 'string'
  ? { provider: resolve.provider.slice(0, 30), id: resolve.id.slice(0, 100), ...(resolve.music === true ? { music: true } : {}) } : null);
const matchOf = (match) => (match && typeof match === 'object' && typeof match.title === 'string' && match.title
  ? { title: match.title.slice(0, 200), artists: (Array.isArray(match.artists) ? match.artists : []).filter((artist) => typeof artist === 'string').slice(0, 10).map((artist) => artist.slice(0, 200)),
    album: typeof match.album === 'string' ? match.album.slice(0, 200) : '', duration: Number(match.duration) > 0 ? Number(match.duration) : 0 } : null);

/**
 * Downloads files: [{ key, url, name, extension, format, kind, size, variant?, audio?, headers?, tags?, resolve?, match? }] with
 * the advanced options. Plain ones go to the browser's downloads at once; the rest (several connections, a speed limit,
 * streams, separate picture and sound, rows resolved when downloaded, converted, cut, tagged or zipped, YouTube's files,
 * which it slows down when read whole) to the download manager page. A plain one in turbo, or to start later (when the
 * download queue has room, at a time), goes to the download manager's own (utils/download-center.js, the plan). Answers
 * { ok, direct, managed, failed, planned }.
 */
export async function downloadMedia(tabId, files, rawOptions) {
  const tab = await chrome.tabs.get(tabId);
  const options = downloadOptions(rawOptions);
  const referer = options.referer || (isWebUrl(tab.url) ? tab.url : '');
  const list = (Array.isArray(files) ? files : []).filter((file) => file && isDownloadable(file.url) && typeof file.name === 'string').slice(0, LIMITS.MEDIA_DOWNLOAD_MAX);
  const zip = options.zip && !options.images && list.length > 1 ? { id: `${Date.now().toString(36)}zip`, name: zipName(tab) || 'media', size: list.length } : null;
  const images = options.images ? { id: `${Date.now().toString(36)}images`, size: list.length, site: hostOf(tab.url).replace(/^www\./, '') } : null;
  // A file's own `convert` ('' for one that can't be: a picture, subtitles) stands for the options' one.
  const convertOf = (file) => (typeof file.convert === 'string' ? (CONVERT_FORMAT.test(file.convert) ? file.convert : '') : options.convert);
  const plain = (file) => !zip && !images && !options.studio && !isStream(file.format) && options.connections <= 1 && !options.speedLimit && !convertOf(file) && !options.trim && !(options.tags && file.tags)
    && !soundOf(file.audio) && !resolveOf(file.resolve) && !matchOf(file.match) && !googleVideo(file.url) && !headersOf(file.headers);
  for (const file of list) await useHeaders([file.url, soundOf(file.audio) && file.audio.url].filter(Boolean), headersOf(file.headers), referer);
  let direct = 0, managed = 0, failed = 0, planned = 0;
  // (turbo and the plan: web addresses only, not from a private window, not with "Ask where to save")
  const own = (file) => (options.turbo || options.start !== 'now') && /^https?:/i.test(file.url) && !tab.incognito && !options.saveAs;
  const shown = [];
  const started = {};
  const jobs = {};
  const keys = [];
  for (const [index, file] of list.entries()) {
    const name = safeFileName(file.name) || 'media';
    const extension = String(file.extension || '').replace(/[^a-z0-9]/gi, '').slice(0, 5).toLowerCase();
    const fileName = extension ? `${name}.${extension}` : name;
    if (typeof file.key === 'string') keys.push(file.key);
    if (plain(file) && own(file)) {
      const filename = options.folder ? `${options.folder}/${fileName}` : fileName;
      try {
        if (options.start === 'now') {
          if ((await startDownload({ url: file.url, filename, conflictAction: options.conflict, referrer: referer, turbo: true, tabId })).ok) direct++; else failed++;
        } else {
          const entry = { url: file.url, filename, referrer: referer, turbo: options.turbo, repeat: 'once', at: options.start === 'at' ? options.startAt : 0 };
          if ((await planAction({ action: 'plan-add', entry })).ok) planned++; else failed++;
        }
      } catch { failed++; }
    } else if (plain(file)) {
      try {
        const id = await downloadNamed({ url: file.url, filename: options.folder ? `${options.folder}/${fileName}` : fileName, conflictAction: options.conflict, saveAs: options.saveAs, ...privateDownload(tab) });
        direct++;
        if (options.showWhenDone && Number.isInteger(id)) shown.push(id);
        if (Number.isInteger(id) && isWebUrl(file.url) && !tab.incognito) {
          started[id] = { tabId, file: { url: file.url, name, extension, format: String(file.format || '').slice(0, 8), kind: file.kind, size: Number(file.size) > 0 ? Number(file.size) : 0 }, options: { ...options, referer } };
        }
      } catch { failed++; }
    } else {
      const id = newJobId();
      jobs[downloadJobKey(id)] = { id, ...managedJob(file, { name, extension, options, convert: convertOf(file), referer, created: Date.now() + index, zip, images }), ...(tab.incognito ? { private: true } : {}) };
      managed++;
    }
  }
  if (keys.length && (direct || managed || planned)) await noteDownloaded(keys);
  if (shown.length) {
    const stored = await chrome.storage.session.get(KEY.DOWNLOAD_SHOW).catch(() => ({}));
    await chrome.storage.session.set({ [KEY.DOWNLOAD_SHOW]: [...(stored[KEY.DOWNLOAD_SHOW] || []), ...shown].slice(-200) }).catch(() => {});
  }
  if (Object.keys(started).length) {
    const stored = await chrome.storage.session.get(KEY.DOWNLOAD_DIRECT).catch(() => ({}));
    const kept = Object.entries({ ...(stored[KEY.DOWNLOAD_DIRECT] || {}), ...started }).slice(-100);
    await chrome.storage.session.set({ [KEY.DOWNLOAD_DIRECT]: Object.fromEntries(kept) }).catch(() => {});
  }
  if (managed) {
    await chrome.storage.session.set(jobs);
    await openDownloadPage(tab);
  }
  return { ok: !failed, direct, managed, failed, planned };
}

const newJobId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
/** What a download from a private window adds: Firefox keeps it with that window's downloads (Chrome can't say). */
export const privateDownload = (from) => (IS_FIREFOX && from && (from.incognito || from.private) ? { incognito: true } : {});

/** A file as the download manager page's job (download.js). */
function managedJob(file, { name, extension, options, convert, referer, created, zip = null, images = null }) {
  const variant = file.variant && typeof file.variant === 'object' ? { height: Number(file.variant.height) || 0, bandwidth: Number(file.variant.bandwidth) || 0 } : null;
  const sound = soundOf(file.audio), headers = headersOf(file.headers), tags = options.tags ? tagsOf(file.tags) : null, resolve = resolveOf(file.resolve), match = matchOf(file.match);
  const choice = isStream(file.format) ? choiceOf(file.choice) : null; // (the picker's tracks, muxed into one file: download.js)
  const container = choice && ['mkv', 'mp4'].includes(file.container) ? file.container : 'auto';
  // (the page's links, archives, SVGs and icons: pictures or files saved as they came)
  const resource = RESOURCE_KINDS.includes(file.kind) ? (file.kind === 'svg' || file.kind === 'icon' ? 'image' : 'file') : '';
  return {
    url: file.url, name, extension: extension || (resource ? 'bin' : 'mp4'), format: String(file.format || '').slice(0, 8),
    kind: resource || kindOfFormat(file.format) || (MEDIA_KINDS.includes(file.kind) ? file.kind : 'video'),
    size: Number(file.size) > 0 ? Number(file.size) : 0, variant, ...options, convert, referer, created,
    ...(sound ? { sound } : {}), ...(headers ? { headers } : {}), ...(tags ? { tags } : {}), ...(resolve ? { resolve } : {}), ...(match ? { match } : {}),
    ...(choice ? { choice, container } : {}),
    zip: zip || undefined, images: images || undefined, // (the group, not the options' yes / no)
  };
}

/** The download manager page: the one open already, else a new tab next to the page, in the background (`show`: brought to the front). */
export async function openDownloadPage(tab, show = false) {
  const url = chrome.runtime.getURL(DOWNLOAD_PAGE);
  const open = await chrome.tabs.query({ url }).catch(() => []);
  if (!open.length) {
    if (opensOutsidePrivate(url, tab && tab.incognito)) return ((await chrome.windows.create({ url, focused: show })).tabs || [])[0] || null;
    return chrome.tabs.create({ url, active: show, ...(tab ? { windowId: tab.windowId, index: tab.index + 1, openerTabId: tab.id } : {}) });
  }
  if (show) {
    await chrome.tabs.update(open[0].id, { active: true });
    await chrome.windows.update(open[0].windowId, { focused: true }).catch(() => {});
  }
  return open[0];
}

// ------------------------------------------------------------------------------ the right-click menus' downloads (background.js)
/** A found row as downloadMedia takes it. */
function fileOf(item) {
  const file = { key: item.key, url: item.url, name: item.name || 'media', extension: extensionFor(item), format: item.format, kind: item.kind, size: Number(item.size) || 0 };
  for (const field of ['audio', 'headers', 'tags', 'match', 'resolve']) if (item[field]) file[field] = item[field];
  return file;
}

/**
 * A page's best video or sound (bestMedia, after asking the servers the sizes no one knows yet), or all its pictures in one
 * ZIP ('image'), downloaded without opening the list. A page with no sound of its own (a plain video) gets its best video's
 * sound, saved as M4A. Answers downloadMedia's answer with { count, name }, or { ok: false, count: 0 } when it has none.
 */
export async function downloadFromPage(tabId, kind) {
  const answer = await findMedia(tabId, { scan: true });
  if (kind === 'image') {
    const images = answer.items.filter((item) => item.kind === 'image' && isDownloadable(item.url)).slice(0, LIMITS.MEDIA_DOWNLOAD_MAX);
    if (!images.length) return { ok: false, count: 0 };
    return { ...(await downloadMedia(tabId, images.map(fileOf), { zip: images.length > 1 })), count: images.length };
  }
  const playable = answer.items.filter((item) => item.kind === 'video' || item.kind === 'audio');
  const unknown = playable.filter((item) => !item.resolve && !item.match && item.format !== 'mse' && isWebUrl(item.url) && (isStream(item.format) ? !item.variants : !(item.size > 0)));
  if (unknown.length) {
    const results = await probeMedia(tabId, unknown.map(({ key, url, format }) => ({ key, url, format }))).catch(() => []);
    for (const result of results) { const item = playable.find((entry) => entry.key === result.key); if (item) Object.assign(item, withoutKey(result)); }
  }
  let best = bestMedia(playable, kind), convert = null;
  if (!best && kind === 'audio') {
    best = bestMedia(playable, 'video');
    if (best && canConvert(best.format, 'm4a', 'video')) convert = 'm4a'; else best = null;
  }
  if (!best) return { ok: false, count: 0 };
  const file = { ...fileOf(best), ...(convert ? { convert, extension: convert, kind: 'audio' } : {}) };
  return { ...(await downloadMedia(tabId, [file], {})), count: 1, name: best.name };
}

/** A data: address's format ('png' for data:image/png), or ''. */
const dataFormat = (url) => { const type = /^data:([a-z]+\/[a-z0-9.+-]+)/i.exec(url); return type ? (classify({ url: '', mime: type[1] }) || {}).format || '' : ''; };

/** The video, sound or picture right-clicked on a page (its `url`: the element's source), downloaded as it is. */
export async function downloadElement(tabId, { url, kind }) {
  if (!isDownloadable(url) || !MEDIA_KINDS.includes(kind)) return { ok: false, direct: 0, managed: 0, failed: 1 };
  const tab = await chrome.tabs.get(tabId);
  const type = url.startsWith('data:') ? { format: dataFormat(url) } : classify({ url }) || {};
  const format = type.format || extensionOf(url) || { video: 'mp4', audio: 'mp3', image: 'jpg', subtitle: 'vtt' }[kind];
  const file = { url, kind, format, name: mediaName({ url, title: tab.title || '' }), extension: extensionFor({ kind, format }), ...(isWebUrl(url) ? { key: mediaKey(url) } : {}) };
  return downloadMedia(tabId, [file], {});
}

/** What a server says when it refuses a file to a download that isn't the page's (no Referer, no cookies it wanted). */
const REFUSED = /^SERVER_(?:BAD_CONTENT|FORBIDDEN|UNAUTHORIZED|FAILED)$/;
let directTurn = Promise.resolve(); // (one change at a time: KEY.DOWNLOAD_DIRECT is read, then written)

/**
 * downloads.onChanged: a finished download that was asked to be shown in its folder is; a direct one the server refused
 * (the browser's downloads send no Referer) leaves the browser's list and is taken again by the download manager page, whose
 * requests carry the page as Referer.
 */
export async function downloadChanged(delta) {
  if (!delta || !delta.state || delta.state.current === 'in_progress') return;
  await (directTurn = directTurn.then(() => retryRefused(delta)).catch(() => {}));
  if (delta.state.current !== 'complete') return;
  const stored = await chrome.storage.session.get(KEY.DOWNLOAD_SHOW).catch(() => ({}));
  const waiting = stored[KEY.DOWNLOAD_SHOW] || [];
  if (!waiting.includes(delta.id)) return;
  await chrome.storage.session.set({ [KEY.DOWNLOAD_SHOW]: waiting.filter((id) => id !== delta.id) }).catch(() => {});
  try { chrome.downloads.show(delta.id); } catch {}
}

async function retryRefused(delta) {
  const stored = await chrome.storage.session.get(KEY.DOWNLOAD_DIRECT).catch(() => ({}));
  const started = stored[KEY.DOWNLOAD_DIRECT] || {};
  const entry = started[delta.id];
  if (!entry) return;
  delete started[delta.id];
  await chrome.storage.session.set({ [KEY.DOWNLOAD_DIRECT]: started }).catch(() => {});
  if (delta.state.current !== 'interrupted') return;
  let reason = delta.error && delta.error.current;
  if (!reason) reason = ((await chrome.downloads.search({ id: delta.id }).catch(() => []))[0] || {}).error;
  const { file, tabId } = entry;
  if (!REFUSED.test(reason || '') || !file || !isWebUrl(file.url)) return;
  const options = downloadOptions(entry.options);
  await chrome.downloads.erase({ id: delta.id }).catch(() => {});
  await useReferer([file.url], options.referer);
  const id = newJobId();
  const job = managedJob(file, { name: safeFileName(file.name) || 'media', extension: String(file.extension || ''), options, convert: '', referer: options.referer, created: Date.now() });
  await chrome.storage.session.set({ [downloadJobKey(id)]: { id, ...job } });
  await openDownloadPage(await chrome.tabs.get(tabId).catch(() => null));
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

// ------------------------------------------------------------------------- the page's links, archives, SVGs and icons
const MANIFEST_MAX = 256 * 1024;
const IMAGE_FETCH_MAX = 24 * 1024 * 1024; // a picture fetched to be converted in the switcher (it goes there as a data: URL)
const IMAGE_FETCH_MILLISECONDS = 30000;
const INSPECT_MAX = 100; // links asked about at a time (on demand only: the Archives kind's "Check")

/**
 * The Links, Archives, SVGs and Icons rows of a tab: { ok, items, blocked, truncated, url, title }. Its frames are read once
 * (scanPageResources, given LIMITS.MEDIA_SCAN_MILLISECONDS), its web app manifest fetched for its icons, and /favicon.ico
 * asked about when the page names no favicon. What the page answers is checked (utils/page-resources.js).
 */
export async function findResources(tabId) {
  const tab = await chrome.tabs.get(tabId);
  let blocked = false;
  const results = await withTimeout(chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: scanPageResources }), LIMITS.MEDIA_SCAN_MILLISECONDS)
    .catch(() => { blocked = true; return []; });
  const frames = (results || []).map((result) => (result && result.result && typeof result.result === 'object' ? { ...result.result, frameId: Number.isInteger(result.frameId) ? result.frameId : 0 } : null)).filter(Boolean);
  const top = frames.find((frame) => frame.frameId === 0) || {};
  const pageUrl = isWebUrl(tab.url) ? tab.url : isWebUrl(top.url) ? top.url : '';
  const list = (value, max) => (Array.isArray(value) ? value.slice(0, max) : []);
  const icons = list(top.icons, 100);
  const [manifest, fallback] = await Promise.all([
    isWebUrl(top.manifest) ? readManifest(top.manifest) : [],
    !icons.some((icon) => icon && icon.rel === 'icon') && pageUrl ? faviconAt(pageUrl) : '',
  ]);
  const items = [
    ...collectLinks(frames, pageUrl), ...collectSvgs(frames, tab.title || ''),
    ...discoverIcons({ icons, tiles: list(top.tiles, 20), social: list(top.social, 20), manifest, fallback }, pageUrl),
  ];
  const before = await readDownloaded();
  for (const item of items) if (before.has(item.key.slice(0, 1000))) item.downloaded = true;
  return { ok: true, items, blocked: blocked || !frames.length, truncated: frames.some((frame) => frame.truncated === true), url: tab.url || '', title: tab.title || '' };
}

async function readManifest(url) {
  try {
    const response = await timedFetch(url);
    if (!response.ok || sizeFromHeaders(response.headers) > MANIFEST_MAX) return [];
    const text = await response.text();
    return text.length > MANIFEST_MAX ? [] : manifestIcons(JSON.parse(text), response.url || url);
  } catch { return []; }
}
// (a site without one answers its page, or a 404, at /favicon.ico)
async function faviconAt(pageUrl) {
  const url = new URL('/favicon.ico', pageUrl).href;
  const response = await timedFetch(url, { method: 'HEAD' }).catch(() => null);
  return response && response.ok && !/html|text/i.test(response.headers.get('content-type') || '') ? url : '';
}

/**
 * Links asked what they are (HEAD, else their first byte), on demand: { ok, results: [{ key, size, mime }], archives } with an
 * Archives row for each one the server says is an archive (its Content-Type or Content-Disposition).
 */
export async function inspectLinks(tabId, links) {
  const tab = await chrome.tabs.get(tabId);
  const text = (value, max) => (typeof value === 'string' ? value.slice(0, max) : '');
  const wanted = (Array.isArray(links) ? links : []).filter((link) => link && typeof link.key === 'string' && isWebUrl(link.url)).slice(0, INSPECT_MAX)
    .map((link) => ({ key: link.key.slice(0, 9000), url: link.url, name: text(link.name, 120) || 'file', text: text(link.text, 200), host: hostOf(link.url), external: link.external === true, sources: ['page'] }));
  await useReferer(wanted.map((link) => link.url), tab.url);
  const results = [], archives = [];
  let next = 0;
  const worker = async () => {
    while (next < wanted.length) {
      const link = wanted[next++];
      const found = await probeFile(link.url).catch(() => null);
      if (!found) continue;
      results.push({ key: link.key, size: found.size || 0, ...(found.mime ? { mime: found.mime } : {}) });
      const archive = archiveFromProbe(link, { mime: found.mime, disposition: found.disposition, size: found.size });
      if (archive) archives.push(archive);
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  return { ok: true, results, archives };
}

/**
 * A picture fetched for the switcher or the photo editor, with the page (`pageUrl`) as Referer and its cookies:
 * { ok, type, bytes } or { ok: false, status, tooLarge }.
 */
export async function fetchPictureBytes(url, pageUrl, max = IMAGE_FETCH_MAX) {
  if (!isWebUrl(url)) return { ok: false };
  await useReferer([url], pageUrl);
  const response = await timedFetch(url, {}, IMAGE_FETCH_MILLISECONDS).catch(() => null);
  if (!response || !response.ok) return { ok: false, status: response ? response.status : 0 };
  if (sizeFromHeaders(response.headers) > max) return { ok: false, tooLarge: true };
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length > max) return { ok: false, tooLarge: true };
  return { ok: true, type: (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase(), bytes };
}

/** A picture fetched for the switcher to convert (with the page as Referer, its cookies): { ok, type, data: a data: URL }. */
export async function fetchImage(tabId, url) {
  if (!isWebUrl(url)) return { ok: false };
  const tab = await chrome.tabs.get(tabId);
  const fetched = await fetchPictureBytes(url, tab.url);
  if (!fetched.ok) return fetched;
  const { type, bytes } = fetched;
  let binary = '';
  for (let start = 0; start < bytes.length; start += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(start, start + 0x8000));
  return { ok: true, type, data: `data:${/^[\w.+-]+\/[\w.+-]+$/.test(type) ? type : 'application/octet-stream'};base64,${btoa(binary)}` };
}

/** The download manager page's MESSAGE.MEDIA_FILES ('resolve' only, about no tab) -> its answer. */
export function downloadPageAction(message) {
  if (message.action !== 'resolve') return Promise.resolve({ ok: false });
  return resolveDownload({ resolve: resolveOf(message.resolve), match: matchOf(message.match), prefer: message.prefer && typeof message.prefer === 'object' ? message.prefer : {} });
}

// ------------------------------------------------------------------------- stream tracks, live recordings, subtitles
const errorText = (error) => String((error && error.message) || error || '').slice(0, 200);
const choiceOf = (choice) => {
  if (!choice || typeof choice !== 'object') return null;
  const ids = (list) => (Array.isArray(list) ? list : []).filter((id) => typeof id === 'string').slice(0, 20).map((id) => id.slice(0, 100));
  return { video: typeof choice.video === 'string' ? choice.video.slice(0, 100) : null, audios: ids(choice.audios), subtitles: ids(choice.subtitles) };
};
const clampNumber = (value, min, max) => Math.max(min, Math.min(max, Math.round(Number(value) || 0)));
// The switcher's preferences for a stream's tracks (Settings > Downloads), when it chose none itself.
const preferOf = (prefer) => {
  if (!prefer || typeof prefer !== 'object') return {};
  const language = (value) => (typeof value === 'string' ? value.slice(0, 20) : '');
  return { audioLanguage: language(prefer.audioLanguage), subtitleLanguages: (Array.isArray(prefer.subtitleLanguages) ? prefer.subtitleLanguages : []).slice(0, 20).map(language).filter(Boolean), maxHeight: clampNumber(prefer.maxHeight, 0, 10000) };
};

/** A stream's tracks for the picker (readStreamTracks), read with the page as Referer: { ok, model } or { ok: false, error }. */
async function streamTracks(tabId, url) {
  if (!isWebUrl(url)) return { ok: false, error: 'address' };
  const tab = await chrome.tabs.get(tabId);
  await useReferer([url], isWebUrl(tab.url) ? tab.url : '');
  try {
    const model = await readStreamTracks(url, { fetch: timedFetch });
    await useReferer([...model.videos, ...model.audios, ...model.subtitles].map((track) => track.url).filter(isWebUrl), isWebUrl(tab.url) ? tab.url : '');
    return { ok: true, model };
  } catch (error) { return { ok: false, error: errorText(error) }; }
}

/**
 * A live stream recorded (utils/recordings.js): { url, choice? (the picker's; by default the best), start: 'now' | 'rewind',
 * minutes, megabytes (0: no limit), prefer? (the preferred languages and largest picture, when no choice) }. A protected one isn't: { ok: false, error: 'drm', drm }.
 */
async function recordStream(tabId, message) {
  const url = String(message.url || '');
  if (!isWebUrl(url)) return { ok: false, error: 'address' };
  const tab = await chrome.tabs.get(tabId);
  const referrer = isWebUrl(tab.url) ? tab.url : '';
  await useReferer([url], referrer);
  let model;
  try { model = await readStreamTracks(url, { fetch: timedFetch }); } catch (error) { return { ok: false, error: errorText(error) }; }
  if (!model.live) return { ok: false, error: 'not live' };
  const tracks = recordingTracks(model, choiceOf(message.choice) || pickTracks(model, preferOf(message.prefer)), url);
  if (model.protected || !tracks.length) return { ok: false, error: 'drm', drm: model.drm };
  const id = await startRecording({
    format: model.format, url, title: typeof message.name === 'string' && message.name ? message.name.slice(0, 200) : tab.title || '', tabId, incognito: !!tab.incognito, referrer,
    start: message.start === 'rewind' ? 'rewind' : 'now', tracks,
    limits: { seconds: clampNumber(message.minutes, 0, 24 * 60) * 60, bytes: clampNumber(message.megabytes, 0, 100_000) * 1_000_000 },
  });
  return id ? { ok: true, id } : { ok: false, error: 'start' };
}

const SHIFT_MAX = 600_000;
/**
 * A subtitle track saved as SRT or WebVTT: { url (a file, or a page's captured cues), track? ({ url, id, segmented }: a
 * stream's, `streamUrl` its playlist or manifest, `format` 'hls' | 'dash'), to: 'srt' | 'vtt', shift (milliseconds),
 * keepStyling, name }. → { ok, id } or { ok: false, error }.
 */
async function saveSubtitle(tabId, message) {
  const tab = await chrome.tabs.get(tabId);
  const to = message.to === 'vtt' ? 'vtt' : 'srt';
  const track = message.track && typeof message.track === 'object' ? { url: String(message.track.url || ''), id: String(message.track.id || ''), segmented: message.track.segmented === true } : null;
  const streamUrl = isWebUrl(message.streamUrl) ? message.streamUrl : '';
  const url = track ? track.url : String(message.url || '');
  const captured = /^data:text\/vtt[;,]/.test(url);
  if (!captured && !isWebUrl(url) && !(track && streamUrl)) return { ok: false, error: 'address' };
  try {
    let text;
    if (captured) text = await (await fetch(url)).text();
    else {
      await useReferer([url, streamUrl].filter(isWebUrl), isWebUrl(tab.url) ? tab.url : '');
      text = await readSubtitleTrack(track || { url }, { fetch: timedFetch, streamUrl, format: message.format === 'dash' ? 'dash' : 'hls' });
    }
    const converted = convertSubtitles(text, { to, keepStyling: message.keepStyling !== false, shift: clampNumber(message.shift, -SHIFT_MAX, SHIFT_MAX) });
    const base = safeFileName(typeof message.name === 'string' ? message.name : '') || mediaName({ url: isWebUrl(url) ? url : tab.url || '', title: tab.title || '' }) || 'subtitles';
    const fileName = `${base}.${to}`;
    const filename = (await folderedName(isWebUrl(url) ? url : isWebUrl(tab.url) ? tab.url : '', fileName)) || fileName;
    const id = await downloadNamed({ url: `data:${to === 'vtt' ? 'text/vtt' : 'application/x-subrip'};charset=utf-8,${encodeURIComponent(converted)}`, filename, conflictAction: 'uniquify', saveAs: false, ...privateDownload(tab) });
    return { ok: true, id };
  } catch (error) { return { ok: false, error: errorText(error) }; }
}

/** The switcher's MESSAGE.MEDIA_FILES: { action, tabId, ... } -> its answer. */
export function mediaFilesAction(message) {
  const tabId = message.tabId;
  if (message.action === 'forget-downloaded') return forgetDownloaded();
  if (!Number.isInteger(tabId) || tabId < 0) return Promise.resolve({ ok: false });
  switch (message.action) {
    case 'find': return findMedia(tabId, { scan: message.scan !== false });
    case 'lookup': return lookupMedia(tabId, message.url);
    case 'manager': return chrome.tabs.get(tabId).then((tab) => openDownloadPage(tab, true)).then(() => ({ ok: true }), () => ({ ok: false }));
    case 'probe': return probeMedia(tabId, message.items).then((results) => ({ ok: true, results }));
    case 'download': return downloadMedia(tabId, message.items, message.options);
    case 'search': return setMediaSearch(tabId, message.mode);
    case 'recorder': return recorderAction(tabId, message.mode, message.value);
    case 'resources': return findResources(tabId);
    case 'inspect-links': return inspectLinks(tabId, message.links);
    case 'fetch-image': return fetchImage(tabId, message.url);
    case 'tracks': return streamTracks(tabId, message.url);
    case 'record': return recordStream(tabId, message);
    case 'record-stop': return recordAction({ action: 'record-stop', id: message.id });
    case 'subtitle': return saveSubtitle(tabId, message);
    default: return Promise.resolve({ ok: false });
  }
}
/** For the tests: everything kept in memory forgotten (a worker starting again). */
export function forgetAllMedia() {
  found.clear(); loading.clear(); probed.clear(); recordings.clear(); protectedSites.clear(); pageMedia.clear(); asking.clear(); hostTurns.clear(); searches = null; downloaded = null;
  for (const timer of saveTimers.values()) clearTimeout(timer);
  saveTimers.clear();
}
