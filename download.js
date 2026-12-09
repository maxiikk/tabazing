// The download manager page: the media downloader's downloads that need more than the browser's own (utils/media-downloads.js
// leaves them in storage.session as downloadJobKey(id)): several connections at once, a speed limit, retries, streams (HLS,
// DASH: their parts fetched and joined), YouTube's separate picture and sound (joined: utils/mux.js), rows resolved only now
// (a playlist's videos, tracks found on YouTube Music), converting, cutting and tagging (utils/convert.js), and many files
// as one ZIP. Each file is saved through the browser's downloads once it is whole. The Media studio's exports run here too
// (studio.js: utils/convert.js editMedia), and a media file can be opened in it instead of saved.
import { MESSAGE, KEY, downloadJobKey } from './utils/constants.js';
import { localizePage, loadLang, uiLang } from './utils/i18n.js';
import { translate } from './utils/translations.js';
import { applyAccent } from './utils/accent.js';
import { getPreferences } from './utils/store.js';
import { Transfer, createLimiter, planStream, planChosen, CANCELLED } from './utils/downloader.js';
import { readSubtitleTrack } from './utils/stream-tracks.js';
import { convertSubtitles } from './utils/subtitles.js';
import { formatBytes, formatDuration, isStream, googleVideo, extensionFor, blobOfDataUrl } from './utils/media-files.js';
import { joinTracks } from './utils/mux.js';
import { zipBlobs } from './utils/zip.js';
import { IS_FIREFOX } from './utils/browser.js';
import { downloadNamed } from './utils/download-names.js';
import { getFile, openInStudio, keepFile, studioChannel, putFiles, openImagesPage } from './utils/studio-handoff.js';

await loadLang();
applyAccent((await getPreferences().catch(() => ({}))).accent);
localizePage();
document.title = translate('downloadPageTitle');

const AT_ONCE = [1, 2, 3, 4, 5, 6, 8];
const SPEEDS = [0, 256e3, 512e3, 1e6, 2e6, 5e6, 10e6, 20e6];
const YOUTUBE_PART_BYTES = 10 * 1024 * 1024;
const JOB_PREFIX = downloadJobKey('');
const ACTIVE = ['running', 'paused', 'joining', 'converting', 'saving', 'zipping'];
const jobs = []; // newest first: { ...the job, state, error, note, loaded, total, done, count, speed, transfers, limiter, saved: [download ids], row }
const elements = {
  list: document.getElementById('list'), empty: document.getElementById('empty'), summary: document.getElementById('summary'),
  speed: document.getElementById('speed'), atOnce: document.getElementById('at-once'), clear: document.getElementById('clear'), keepOpen: document.getElementById('keep-open'),
};
const blobUrls = new Map(); // download id -> the object URL it was saved from (let go once saved)
const zipped = new Set();   // the ZIP groups made already
const gathered = new Set(); // the groups of pictures sent to the batch image tools already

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

// -------------------------------------------------------------------------------------------- how many run at once
let atOnce = 3;
for (const count of AT_ONCE) {
  const option = makeElement('option', '', String(count), 'download-at-once-option');
  option.value = String(count);
  elements.atOnce.append(option);
}
chrome.storage.local.get(KEY.DOWNLOADS_AT_ONCE).then((stored) => {
  if (AT_ONCE.includes(stored[KEY.DOWNLOADS_AT_ONCE])) atOnce = stored[KEY.DOWNLOADS_AT_ONCE];
  elements.atOnce.value = String(atOnce);
  startWaiting();
}, () => { elements.atOnce.value = String(atOnce); });
elements.atOnce.addEventListener('change', () => {
  atOnce = Number(elements.atOnce.value) || 3;
  chrome.storage.local.set({ [KEY.DOWNLOADS_AT_ONCE]: atOnce }).catch(() => {});
  startWaiting();
});

// ------------------------------------------------------------------------------------------------------------ the jobs
async function takeJobs() {
  const stored = await chrome.storage.session.get(null).catch(() => ({}));
  const keys = Object.keys(stored).filter((key) => key.startsWith(JOB_PREFIX));
  if (!keys.length) return;
  await chrome.storage.session.remove(keys).catch(() => {});
  const fresh = keys.map((key) => stored[key]).filter((job) => job && typeof job.url === 'string' && !jobs.some((known) => known.id === job.id))
    .sort((a, b) => (a.created || 0) - (b.created || 0));
  for (const job of fresh) {
    jobs.unshift({ ...job, original: job, state: 'waiting', error: '', loaded: 0, total: 0, done: 0, count: 0, speed: 0, transfers: [], saved: [] });
  }
  render();
  startWaiting();
}

function startWaiting() {
  let running = jobs.filter((job) => ACTIVE.includes(job.state)).length;
  for (const job of [...jobs].reverse()) {
    if (running >= atOnce) break;
    if (job.state !== 'waiting') continue;
    running++;
    run(job);
  }
  render();
}

// (a data: URL, the page's inline SVG: read here, as this page may fetch only from the web)
const fetchFile = (url, init = {}) => {
  if (!/^data:/i.test(url)) return fetch(url, { ...init });
  const blob = blobOfDataUrl(url);
  return Promise.resolve(blob ? new Response(blob, { status: 200, headers: { 'content-type': blob.type, 'content-length': String(blob.size) } }) : new Response('', { status: 400 }));
};
const converter = () => import('./utils/convert.js'); // (loaded by the first job that converts: it is large)

/** A row resolved only now (a playlist's video, a track found on YouTube Music): the background finds its file. */
async function resolveJob(job) {
  const toAudio = job.convert && (await converter()).CONVERT_FORMATS.audio.includes(job.convert);
  const quality = toAudio || (job.kind === 'audio' && job.quality === 'best') ? 'audio' : job.quality;
  const answer = await chrome.runtime.sendMessage({ type: MESSAGE.MEDIA_FILES, action: 'resolve', resolve: job.resolve, match: job.match, prefer: { quality } });
  if (!answer || !answer.ok || !answer.item) throw new Error(answer && answer.protected ? 'protected' : 'not found');
  const item = answer.item;
  Object.assign(job, { url: item.url, format: item.format, kind: item.kind, extension: extensionFor(item), size: item.size || 0, sound: item.audio || null, resolved: true });
}

/** What to fetch: a stream's tracks, or the file (and its separate sound). */
async function tracksOf(job) {
  if (isStream(job.format) && job.choice) {
    const plan = await planChosen(job.url, job.choice, { fetch: fetchFile, container: job.container });
    Object.assign(job, { container: plan.container, streamFormat: plan.format });
    return plan.tracks;
  }
  if (isStream(job.format)) return planStream(job.url, { fetch: fetchFile, variant: job.variant, audio: job.audio !== false });
  const tracks = [{ role: job.kind === 'audio' ? 'audio' : 'video', type: 'file', url: job.url, extension: job.extension, mime: '' }];
  if (job.sound) tracks.push({ role: 'audio', type: 'file', url: job.sound.url, extension: job.sound.format === 'webm' ? 'weba' : job.sound.format, mime: '' });
  return tracks;
}

/** Picture and sound fetched apart, as one file when they can be joined (else both, the sound named so). */
async function joined(job, results) {
  if (job.choice) return chosenFile(job, results);
  const video = results.find((result) => result.track.role === 'video'), audio = results.find((result) => result.track.role === 'audio');
  if (results.length === 2 && video && audio) {
    job.state = 'joining';
    render();
    try {
      const data = await joinTracks(video.data, audio.data);
      return [{ data, extension: data.type === 'video/webm' ? 'webm' : 'mp4', role: 'video' }];
    } catch {}
  }
  return results.map(({ track, data }) => ({ data, extension: track.extension || job.extension, role: track.role }));
}

/**
 * The picker's tracks as one file (utils/mux-tracks.js): MKV, or MP4 when the codecs allow (its subtitles WebVTT inside, and
 * beside it as SRT files, which more players read). When they can't be joined, each is saved as it came.
 */
async function chosenFile(job, results) {
  job.state = 'joining';
  render();
  const media = results.filter((result) => result.track.role !== 'subtitle');
  const subtitles = results.filter((result) => result.track.role === 'subtitle');
  const separateAudio = media.some((result) => result.track.role === 'audio');
  const entries = media.map(({ track, data }) => ({ data, take: track.role === 'audio' ? 'audio' : separateAudio ? 'video' : 'all', language: track.language, name: track.name, default: track.default }));
  const texts = subtitles.map(({ track, text }) => ({ text, language: track.language, name: track.name, default: false }));
  const sidecars = () => subtitles.map(({ track, text }, index) => ({
    data: new Blob([convertSubtitles(text, { to: 'srt' })], { type: 'application/x-subrip' }), extension: `${(track.language || String(index + 1)).replace(/[^\w-]/g, '')}.srt`, role: 'subtitle',
  }));
  const { muxTracks } = await import('./utils/mux-tracks.js');
  let format = job.container === 'mp4' ? 'mp4' : 'mkv';
  try {
    let result;
    try { result = await muxTracks({ media: entries, subtitles: texts, format, signal: job.controller.signal }); } catch (error) {
      if (format !== 'mp4' || !error || error.message !== 'codecs') throw error;
      format = 'mkv';
      result = await muxTracks({ media: entries, subtitles: texts, format, signal: job.controller.signal });
    }
    return [{ data: result.blob, extension: format, role: 'video' }, ...(format === 'mp4' ? sidecars() : [])];
  } catch (error) {
    if (job.state === 'cancelled') throw new Error(CANCELLED);
    console.warn('[tabazing] joining the tracks failed', error);
    job.note = translate('downloadJoinFailed');
    return [...media.map(({ track, data }) => ({ data, extension: track.extension || job.extension, role: track.role })), ...sidecars()];
  }
}

/** The tags written into the file, its cover fetched. */
async function tagsOf(job) {
  if (!job.tags) return undefined;
  const { cover, ...text } = job.tags;
  const picture = cover ? await fetch(cover).then((response) => (response.ok ? response.blob() : null), () => null) : null;
  return { ...text, ...(picture && picture.type.startsWith('image/') ? { cover: picture } : {}) };
}

/** Whether a downloaded file is text, not media: a web page, JSON or a playlist an expired or refused link answered with. */
async function isTextNotMedia(data) {
  try {
    const bytes = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(data.slice(0, 256));
    });
    const start = new TextDecoder().decode(bytes).replace(/^\uFEFF/, '').trimStart();
    return /^(?:<(?:!doctype|html|head|body|\?xml|error)|[{[]|#EXTM3U)/i.test(start);
  } catch { return false; }
}

/** The file converted, cut or tagged as asked (an MPEG-TS stream made MP4); kept as it came, with a note, when that fails. */
async function finished(job, files) {
  if (files.length !== 1 || job.choice) return files; // (the picker's tracks, muxed: a rewrite would drop its subtitles)
  const [file] = files;
  const fromStream = file.extension === 'ts';
  const media = job.kind === 'video' || job.kind === 'audio'; // (a picture or subtitles is saved as it came)
  const convert = media ? job.convert : '', trim = media ? job.trim : null, tags = media ? job.tags : null;
  if (!convert && !trim && !tags && !fromStream) return files;
  const to = convert || (fromStream ? 'mp4' : '');
  job.state = 'converting';
  job.converted = 0;
  render();
  const attempt = async (withTags) => (await converter()).convertMedia(file.data, {
    to, trim: trim ? { start: trim.start, ...(trim.end > trim.start ? { end: trim.end } : {}) } : undefined, tags: withTags ? await tagsOf(job) : undefined, signal: job.controller.signal,
    onProgress: (fraction) => { job.converted = fraction; renderSoon(); },
  });
  try {
    let data;
    try { data = await attempt(!!tags); } catch (error) {
      // (the tags are a nicety: a file that takes the rest without them gets it so)
      if (!tags || (!convert && !trim && !fromStream) || job.state === 'cancelled' || (error && error.unreadable)) throw error;
      data = await attempt(false);
    }
    return [{ ...file, data, extension: to || file.extension }];
  } catch (error) {
    if (job.state === 'cancelled') throw new Error(CANCELLED);
    if (await isTextNotMedia(file.data)) throw Object.assign(new Error('not media'), { notMedia: true });
    console.warn('[tabazing] conversion failed', error);
    if (convert || trim) job.note = translate('downloadConvertFailed', { format: (to || file.extension).toUpperCase() });
    return files;
  }
}

// ------------------------------------------------------------------------------------------------- the Media studio
// Its exports run here like downloads (studio.js puts the file in utils/studio-handoff.js and the job in storage.session),
// their progress told to it on the channel; it can cancel them there.
const channel = typeof BroadcastChannel === 'function' ? studioChannel() : null;
const studioPost = (message) => { try { channel?.postMessage(message); } catch {} };
if (channel) {
  channel.onmessage = (event) => {
    const message = event.data || {};
    const job = message.type === 'cancel' && jobs.find((entry) => entry.id === message.job);
    if (job) act(job, 'cancel');
  };
}

async function studioExport(job) {
  const file = await getFile(job.studioExport.key);
  if (!file) throw Object.assign(new Error('studio file gone'), { studioFileGone: true });
  const edit = job.studioExport.edit;
  // (clips joined, music added: the other files were kept with it)
  const combine = edit.combine;
  const others = combine ? await Promise.all([...combine.clips, ...(combine.music ? [combine.music] : [])].map((entry) => getFile(entry.key))) : [];
  if (others.some((entry) => !entry)) throw Object.assign(new Error('studio file gone'), { studioFileGone: true });
  job.state = 'converting';
  job.converted = 0;
  render();
  let told = 0;
  const onProgress = (fraction) => {
    job.converted = fraction;
    renderSoon();
    if (Date.now() - told > 150) { told = Date.now(); studioPost({ type: 'progress', job: job.id, fraction }); }
  };
  const convert = await converter();
  const result = combine
    ? await convert.combineMedia([{ blob: file.blob, ...edit.trim }, ...combine.clips.map((clip, index) => ({ blob: others[index].blob, start: clip.start, end: clip.end }))], edit, {
      size: combine.size, fit: combine.fit, exact: combine.exact, music: combine.music ? { ...combine.music, blob: others[others.length - 1].blob } : null, signal: job.controller.signal, onProgress,
    })
    : await convert.editMedia(file.blob, edit, { source: job.studioExport.source, signal: job.controller.signal, onProgress });
  const target = edit.target || 0;
  if (target && result.size > target) job.note = translate('studioOverTarget', { size: bytes(target) });
  return [{ data: result.blob, extension: result.extension, role: job.kind === 'audio' ? 'audio' : 'video' }];
}

// The last media files made, held for "Edit in Media studio" (only a few: they are in memory).
const RESULTS_HELD = 3;
function holdResult(job, media) {
  job.result = media;
  jobs.filter((entry) => entry.result).slice(RESULTS_HELD).forEach((entry) => { entry.result = null; });
}

async function run(job) {
  Object.assign(job, { state: 'running', error: '', note: '', loaded: 0, total: 0, done: 0, count: 0, speed: 0, transfers: [], startedAt: Date.now(), held: null });
  job.limiter = createLimiter(currentLimit(job));
  job.controller = new AbortController();
  const { signal } = job.controller; // (this run's: Cancel aborts it, even once Retry has started another)
  if (job.zip && zipped.has(job.zip.id)) job.zip = null; // (its ZIP was made without it: it is saved alone)
  if (job.images && gathered.has(job.images.id)) job.images = null; // (and its pictures were opened without it)
  render();
  try {
    if ((job.resolve || job.match) && !job.resolved) await resolveJob(job);
    let files;
    if (job.studioExport) files = await studioExport(job);
    else {
      const tracks = await tracksOf(job);
      if (signal.aborted) return; // (cancelled while its address or its stream's parts were being found: nothing is fetched)
      const results = await Promise.all(tracks.map((track) => {
        if (track.type === 'text') {
          return readSubtitleTrack(track.track, { fetch: fetchFile, streamUrl: job.url, format: job.streamFormat }).then((text) => ({ track, text }));
        }
        const transfer = new Transfer({
          fetch: fetchFile, connections: job.connections, retries: job.retries, limiter: job.limiter, mime: track.mime, onProgress: () => progress(job),
          ...(googleVideo(track.url) ? { maxPart: YOUTUBE_PART_BYTES } : {}),
        });
        job.transfers.push(transfer);
        const blob = track.type === 'segments' ? transfer.segments(track.segments).then((parts) => new Blob(parts, { type: track.mime || '' })) : transfer.file(track.url);
        return blob.then((data) => ({ track, data }));
      }));
      if (job.state === 'cancelled') return;
      job.transfers = [];
      files = await finished(job, await joined(job, results));
    }
    if (job.state === 'cancelled') return;
    const named = files.map((file) => ({ ...file, name: `${files.length > 1 && file.role === 'audio' ? translate('downloadAudioName', { name: job.name }) : job.name}.${file.extension}` }));
    job.size = named.reduce((sum, file) => sum + file.data.size, 0);
    const media = named.length === 1 && (job.kind === 'video' || job.kind === 'audio') ? { blob: named[0].data, name: job.name, extension: named[0].extension } : null;
    if (job.studio && media) {
      // (to edit, not to keep: the studio saves what it makes)
      holdResult(job, media);
      await openInStudio(media.blob, media);
      job.note = translate('downloadInStudio');
      job.state = 'done';
    } else if (job.zip || job.images) {
      job.held = named;
      job.state = 'held';
    } else {
      job.state = 'saving';
      render();
      for (const file of named) await save(job, file.data, file.name);
      if (media) {
        holdResult(job, media);
        keepFile(job.saved[job.saved.length - 1], media);
      }
      job.state = 'done';
    }
    if (job.studioExport) studioPost({ type: 'exported', job: job.id, size: job.size, target: job.studioExport.edit.target || 0 });
  } catch (error) {
    if (job.state === 'cancelled' || (error && (error.message === CANCELLED || error.name === 'AbortError'))) job.state = 'cancelled';
    else {
      job.state = 'failed';
      const status = error && error.status;
      job.error = error && error.message === 'protected' ? translate('downloadProtected')
        : error && error.message === 'live' ? translate('downloadIsLive')
        : error && error.message === 'not found' ? translate('downloadNotFound')
          : error && error.notMedia ? translate('downloadNotMedia')
            : error && error.studioFileGone ? translate('studioFileGone')
              : [401, 403, 404, 410].includes(status) ? translate('downloadRefused', { status })
                : translate('downloadFailed', { reason: String((error && error.message) || error).slice(0, 80) });
    }
    if (job.studioExport) studioPost(job.state === 'cancelled' ? { type: 'cancelled', job: job.id } : { type: 'failed', job: job.id, error: job.error });
  } finally {
    job.transfers = [];
    job.limiter = null;
    await groupWhenReady(job);
    render();
    startWaiting();
  }
}

const groupWhenReady = (job) => (job.zip ? zipWhenReady(job.zip) : job.images ? imagesWhenReady(job.images) : Promise.resolve());
/** A group's downloads that have all ended (held: here, waiting for the others), or null while one hasn't. */
function endedGroup(field, group) {
  const members = jobs.filter((job) => job[field] && job[field].id === group.id);
  return members.length < group.size || members.some((job) => !['held', 'failed', 'cancelled'].includes(job.state)) ? null : members.filter((job) => job.state === 'held');
}
/** A group of pictures, once each has been downloaded: opened together in the batch image tools (images.js), not saved. */
async function imagesWhenReady(group) {
  const held = gathered.has(group.id) ? null : endedGroup('images', group);
  if (!held) return;
  gathered.add(group.id);
  try {
    if (held.length) {
      const files = [...held].reverse().flatMap((job) => job.held.map((file) => ({ blob: file.data, name: job.name, extension: file.extension, site: group.site, date: Date.now() })));
      await openImagesPage(await putFiles(files));
    }
    for (const job of held) { job.state = 'done'; job.note = translate('downloadInImages'); }
  } catch (error) {
    for (const job of held) { job.state = 'failed'; job.error = translate('downloadFailed', { reason: String((error && error.message) || error).slice(0, 80) }); }
  } finally {
    for (const job of held) job.held = null;
  }
}
/** A ZIP group's file, once each of its downloads has ended: what came, in one ZIP (with a list of what didn't, and why). */
async function zipWhenReady(group) {
  const held = zipped.has(group.id) ? null : endedGroup('zip', group);
  if (!held) return;
  zipped.add(group.id);
  if (!held.length) return;
  for (const job of held) { job.state = 'zipping'; job.converted = 0; }
  render();
  const missing = jobs.filter((job) => job.zip && job.zip.id === group.id && (job.state === 'failed' || job.state === 'cancelled'));
  try {
    const files = [...held].reverse().flatMap((job) => job.held);
    if (missing.length) files.push({ name: `${translate('downloadZipMissingFile')}.txt`, data: new Blob([missingList(missing)], { type: 'text/plain' }) });
    const data = await zipBlobs(files, { onProgress: (fraction) => { for (const job of held) job.converted = fraction; renderSoon(); } });
    await save(held[0], data, `${group.name}.zip`);
    const note = missing.length ? translate('downloadInZipMissing', { name: `${group.name}.zip`, count: missing.length }) : translate('downloadInZip', { name: `${group.name}.zip` });
    for (const job of held) { job.state = 'done'; job.note = note; job.saved = held[0].saved; }
  } catch (error) {
    for (const job of held) { job.state = 'failed'; job.error = translate('downloadFailed', { reason: String((error && error.message) || error).slice(0, 80) }); }
  } finally {
    for (const job of held) job.held = null;
  }
}
// The ZIP's note of the files that aren't in it: each one's name, address and why (a retry saves it on its own).
const missingList = (missing) => [
  translate('downloadZipMissingHeading', { count: missing.length }), '',
  ...[...missing].reverse().map((job) => `${job.name}.${job.extension}\r\n  ${/^data:/i.test(job.url) ? job.url.slice(0, 60) + '…' : job.url}\r\n  ${job.state === 'cancelled' ? translate('downloadCancelled') : job.error}`),
].join('\r\n') + '\r\n';

async function save(job, data, fileName) {
  const url = URL.createObjectURL(data);
  try {
    const id = await downloadNamed({ url, filename: job.folder ? `${job.folder}/${fileName}` : fileName, conflictAction: job.conflict || 'uniquify', saveAs: job.saveAs === true,
      ...(IS_FIREFOX && job.private ? { incognito: true } : {}) }); // (Firefox keeps one from a private window with its downloads)
    job.saved.push(id);
    blobUrls.set(id, url);
    if (!job.private && !job.studioExport) rememberSource(id, job.original); // (nothing of a private window is kept; a studio export can't be fetched again)
  } catch (error) { URL.revokeObjectURL(url); throw error; }
}

// The job each saved file came from, so the download manager (download-list.js) can say where it came from and fetch it again.
const SOURCES_MAX = 300;
async function rememberSource(id, original) {
  if (!original) return;
  const stored = (await chrome.storage.local.get(KEY.DOWNLOAD_SOURCES).catch(() => ({})))[KEY.DOWNLOAD_SOURCES];
  const sources = { ...(stored && typeof stored === 'object' ? stored : {}), [id]: { job: original, at: Date.now() } };
  const kept = Object.entries(sources).sort((a, b) => (b[1].at || 0) - (a[1].at || 0)).slice(0, SOURCES_MAX);
  await chrome.storage.local.set({ [KEY.DOWNLOAD_SOURCES]: Object.fromEntries(kept) }).catch(() => {});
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
  else if (action === 'cancel' && ['running', 'paused', 'waiting', 'joining', 'converting', 'held'].includes(job.state)) {
    const wasHeld = job.state === 'held';
    job.transfers.forEach((transfer) => transfer.cancel());
    if (job.controller) job.controller.abort();
    job.state = 'cancelled';
    job.held = null;
    if (wasHeld || ((job.zip || job.images) && !job.controller)) groupWhenReady(job).then(render);
    startWaiting();
  }
  else if (action === 'retry' && ['failed', 'cancelled'].includes(job.state)) { job.state = 'waiting'; startWaiting(); }
  else if (action === 'show' && job.saved.length) chrome.downloads.show(job.saved[job.saved.length - 1]);
  else if (action === 'studio' && job.result) openInStudio(job.result.blob, job.result).catch(() => {});
  else if (action === 'remove' && !ACTIVE.includes(job.state) && job.state !== 'held') jobs.splice(jobs.indexOf(job), 1);
  render();
}

elements.clear.addEventListener('click', () => {
  for (let i = jobs.length - 1; i >= 0; i--) if (['done', 'failed', 'cancelled'].includes(jobs[i].state)) jobs.splice(i, 1);
  render();
});
window.addEventListener('beforeunload', (event) => {
  if (jobs.some((job) => [...ACTIVE, 'waiting', 'held'].includes(job.state))) { event.preventDefault(); event.returnValue = ''; }
});

// ------------------------------------------------------------------------------------------------------------ drawing
let renderTimer = 0;
function renderSoon() { if (!renderTimer) renderTimer = setTimeout(() => { renderTimer = 0; render(); }, 200); }

/** The row's status line: how much of how much, how fast, how long left; or how it ended. */
function statusOf(job) {
  if (job.state === 'waiting') return translate('downloadWaiting');
  if (job.state === 'saving') return translate('downloadSaving');
  if (job.state === 'joining') return translate('downloadJoining');
  if (job.state === 'converting') return translate('downloadConverting', { percent: Math.round((job.converted || 0) * 100) });
  if (job.state === 'held') return translate('downloadHeld');
  if (job.state === 'zipping') return translate('downloadZipping', { percent: Math.round((job.converted || 0) * 100) });
  if (job.state === 'done') return [translate('downloadDone', { size: bytes(job.size || job.loaded) }), job.note].filter(Boolean).join(' · ');
  if (job.state === 'failed') return job.error;
  if (job.state === 'cancelled') return translate('downloadCancelled');
  const parts = [];
  if (!job.transfers.length || (!job.loaded && !job.count)) parts.push(translate('downloadPreparing'));
  else {
    const total = expectedTotal(job);
    parts.push(total ? translate('downloadProgress', { loaded: bytes(job.loaded), total: bytes(total) }) : bytes(job.loaded));
    if (job.count) parts.push(translate('downloadParts', { done: job.done, count: job.count }));
  }
  if (job.state === 'paused') parts.push(translate('downloadPaused'));
  else if (job.speed > 0) {
    parts.push(formatBytes(job.speed, uiLang(), true));
    const total = expectedTotal(job);
    if (total > job.loaded) parts.push(translate('downloadTimeLeft', { time: formatDuration((total - job.loaded) / job.speed) }));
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
  if (job.state === 'done' || job.state === 'held') return 1;
  if (job.state === 'converting' || job.state === 'zipping') return job.converted || 0;
  const total = expectedTotal(job);
  if (job.count) return job.done / job.count;
  return total ? Math.min(1, job.loaded / total) : 0;
}

const BUTTONS = {
  waiting: ['cancel'], running: ['pause', 'cancel'], paused: ['resume', 'cancel'], joining: ['cancel'], converting: ['cancel'], held: ['cancel'], saving: [], zipping: [],
  done: ['show', 'remove'], failed: ['retry', 'remove'], cancelled: ['retry', 'remove'],
};
const BUTTON_LABELS = {
  pause: 'downloadPause', resume: 'downloadResume', cancel: 'cancel', retry: 'downloadRetry', show: 'downloadShowFile', remove: 'downloadRemove',
  studio: 'studioEditIn',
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
    const extension = job.convert ? `.${job.convert}` : isStream(job.format) || job.resolve || job.match ? '' : `.${job.extension}`;
    row.querySelector('.name').textContent = `${job.name}${extension}`;
    row.querySelector('.status').textContent = statusOf(job);
    const percent = Math.round(fraction(job) * 100);
    const bar = row.querySelector('.bar');
    bar.setAttribute('aria-valuenow', String(percent));
    bar.setAttribute('aria-valuetext', statusOf(job));
    bar.classList.toggle('busy', (job.state === 'running' && !percent) || job.state === 'joining');
    bar.firstChild.style.width = `${percent}%`;
    const wanted = [...BUTTONS[job.state]]
      .filter((action) => action !== 'show' || job.saved.length);
    if (job.state === 'done' && job.result) wanted.splice(wanted.indexOf('remove'), 0, 'studio');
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
  const active = jobs.filter((job) => ACTIVE.includes(job.state)).length, waiting = jobs.filter((job) => job.state === 'waiting' || job.state === 'held').length;
  elements.keepOpen.hidden = !(active || waiting);
  const summary = jobs.length ? translate('downloadSummary', { active, waiting }) : '';
  if (elements.summary.textContent !== summary) elements.summary.textContent = summary;
  const running = jobs.filter((job) => job.state === 'running');
  const percent = running.length ? Math.round((running.reduce((sum, job) => sum + fraction(job), 0) / running.length) * 100) : -1;
  document.title = percent >= 0 ? translate('downloadPageProgress', { percent }) : translate('downloadPageTitle');
  document.dispatchEvent(new CustomEvent('download-jobs', { detail: { count: jobs.length, active, waiting, percent } })); // (download-list.js)
}

elements.list.tabIndex = -1;
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'session' && Object.keys(changes).some((key) => key.startsWith(JOB_PREFIX) && changes[key].newValue)) takeJobs();
});
render();
await takeJobs();
