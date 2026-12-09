// The download manager's own logic, for every download of the browser (download-list.js draws it on the download page, the
// switcher's header shows the running ones, utils/download-watch.js keeps the toolbar icon and the rules): what kind of file a
// download is, the state it is in, finding, sorting and grouping them, how fast they go and how long they have left, the
// totals the page's header shows, the rules that choose a download's folder and name, the toolbar icon's progress ring, and
// the manager's settings. Pure: no chrome.*, no DOM (the ring is drawn on the canvas context it is given).

// ------------------------------------------------------------------------------------------------------- file types
export const FILE_TYPES = Object.freeze(['video', 'audio', 'image', 'document', 'archive', 'program', 'code', 'other']);
const TYPE_EXTENSIONS = {
  video: 'mp4 m4v mkv webm mov avi wmv flv mpg mpeg 3gp m2ts ogv',
  audio: 'mp3 m4a aac wav flac ogg oga opus wma weba aiff mid midi',
  image: 'jpg jpeg png gif webp avif bmp svg ico tif tiff heic heif jxl psd',
  document: 'pdf doc docx odt rtf txt md csv tsv xls xlsx ods ppt pptx odp epub mobi html htm log srt vtt',
  archive: 'zip rar 7z tar gz tgz bz2 xz zst iso cab',
  program: 'exe msi msix appx apk deb rpm pkg dmg jar bat cmd sh ps1 appimage crx xpi',
  code: 'js mjs cjs ts tsx jsx json xml yaml yml toml ini css scss less py rb go rs java kt swift c h cpp hpp cs php sql lua pl r ipynb wasm',
};
const BY_EXTENSION = new Map(Object.entries(TYPE_EXTENSIONS).flatMap(([type, list]) => list.split(' ').map((extension) => [extension, type])));
const MIME_TYPES = [
  [/^video\//, 'video'], [/^audio\//, 'audio'], [/^image\//, 'image'],
  [/javascript|ecmascript|json|xml|yaml|toml|x-python|text\/css|text\/x-|wasm/, 'code'],
  [/^text\/|pdf|msword|officedocument|opendocument|rtf|epub/, 'document'],
  [/zip|rar|7z|x-tar|gzip|bzip|xz|compressed/, 'archive'],
  [/msdownload|x-msi|android\.package|apple-diskimage|x-executable|x-sh\b|java-archive/, 'program'],
];

/** The last part of a path, whichever slashes it uses ("C:\Users\a\cat.png" -> "cat.png"). */
export function fileNameOf(path) {
  const parts = String(path || '').split(/[\\/]/);
  return parts[parts.length - 1] || '';
}
/** A file name's extension, lower case, without the dot ('' when it has none). */
export function extensionOf(name) {
  const match = /\.([a-z0-9]{1,10})$/i.exec(String(name || ''));
  return match ? match[1].toLowerCase() : '';
}
function nameInUrl(url) {
  try {
    const { protocol, pathname } = new URL(url);
    if (!/^(https?|ftp|file):$/.test(protocol)) return '';
    return decodeURIComponent(pathname.split('/').pop() || '');
  } catch { return ''; }
}
/** The name a download shows: its file's, else the last part of its address. */
export function downloadName(item) {
  return fileNameOf(item.filename) || nameInUrl(item.finalUrl || item.url) || String(item.url || '').slice(0, 200);
}
/** What kind of file it is (one of FILE_TYPES): by its extension, else by its MIME type. */
export function typeOf(item) {
  const extension = extensionOf(fileNameOf(item.filename)) || extensionOf(nameInUrl(item.finalUrl || item.url));
  if (BY_EXTENSION.has(extension)) return BY_EXTENSION.get(extension);
  const mime = String(item.mime || '').toLowerCase();
  const found = mime && MIME_TYPES.find(([pattern]) => pattern.test(mime));
  return found ? found[1] : 'other';
}
/** A web address's site, without "www." ('' for data:, blob:, file: and the like). */
export function hostOf(url) {
  try {
    const { protocol, hostname } = new URL(url);
    return /^(https?|ftp):$/.test(protocol) ? hostname.replace(/^www\./, '').toLowerCase() : '';
  } catch { return ''; }
}
/** The site a download came from: its address's, else the page's that asked for it (`source`: the media downloader's job). */
export function siteOf(item) {
  return hostOf(item.finalUrl || item.url) || hostOf(item.referrer) || hostOf(item.source) || '';
}

// ------------------------------------------------------------------------------------------------------------ states
// Chrome's (and Firefox's) words for a file it held back as possibly harmful; the others ('safe', 'accepted', a scan that
// said it is fine...) let it be.
const DANGERS = ['file', 'url', 'content', 'uncommon', 'host', 'unwanted', 'sensitiveContentWarning', 'accountCompromise'];
/** running, paused, dangerous (held back, waiting), done, missing (finished, its file gone since), failed or cancelled. */
export function stateOf(item) {
  if (item.state === 'in_progress') return DANGERS.includes(item.danger) ? 'dangerous' : item.paused ? 'paused' : 'running';
  if (item.state === 'complete') return item.exists === false ? 'missing' : 'done';
  if (item.state === 'interrupted') return item.error === 'USER_CANCELED' ? 'cancelled' : 'failed';
  return 'running';
}
export const ACTIVE_STATES = Object.freeze(['running', 'paused', 'dangerous']);
export const ENDED_STATES = Object.freeze(['done', 'missing', 'failed', 'cancelled']);
// Why it failed, in a few kinds a person understands (download-list.js says each in words).
const REASONS = {
  FILE_NO_SPACE: 'space', FILE_ACCESS_DENIED: 'access', FILE_NAME_TOO_LONG: 'name', FILE_TOO_LARGE: 'large', FILE_VIRUS_INFECTED: 'virus',
  FILE_BLOCKED: 'blocked', FILE_SECURITY_CHECK_FAILED: 'blocked', NETWORK_FAILED: 'network', NETWORK_TIMEOUT: 'network', NETWORK_DISCONNECTED: 'network',
  NETWORK_INVALID_REQUEST: 'network', SERVER_CONTENT_LENGTH_MISMATCH: 'network', NETWORK_SERVER_DOWN: 'server', SERVER_FAILED: 'server', SERVER_NO_RANGE: 'server',
  SERVER_UNREACHABLE: 'server', SERVER_CROSS_ORIGIN_REDIRECT: 'server', SERVER_BAD_CONTENT: 'gone', SERVER_UNAUTHORIZED: 'denied', SERVER_FORBIDDEN: 'denied',
  SERVER_CERT_PROBLEM: 'certificate', USER_SHUTDOWN: 'shutdown', CRASH: 'shutdown',
};
export const FAILURE_REASONS = Object.freeze(['space', 'access', 'name', 'large', 'virus', 'blocked', 'network', 'server', 'gone', 'denied', 'certificate', 'shutdown', 'file', 'other']);
export function reasonOf(item) {
  const error = String(item.error || '');
  return REASONS[error] || (error.startsWith('FILE_') ? 'file' : 'other');
}

/**
 * A download as the manager works with it: { id, item, name, site, type, state, started, ended, received, total, size,
 * job }. `job`: the media downloader's job it was saved from (KEY.DOWNLOAD_SOURCES), if it was.
 */
export function describeDownload(item, job = null) {
  const state = stateOf(item);
  const total = item.totalBytes > 0 ? item.totalBytes : 0;
  const received = Math.max(0, item.bytesReceived || 0);
  const size = state === 'done' || state === 'missing' ? item.fileSize > 0 ? item.fileSize : total || received : total;
  return {
    id: item.id, item, job, name: downloadName(item), site: siteOf({ ...item, source: job && job.url }), type: typeOf(item), state,
    started: Date.parse(item.startTime) || 0, ended: Date.parse(item.endTime) || 0, received, total, size,
  };
}
/** How far it is, 0 to 1 (-1: it doesn't know how big it is). */
export function fractionOf(record) {
  if (record.state === 'done' || record.state === 'missing') return 1;
  return record.total ? Math.min(1, record.received / record.total) : -1;
}

// ------------------------------------------------------------------------------------- finding, sorting, grouping
export const STATE_FILTERS = Object.freeze(['all', 'active', 'paused', 'done', 'failed', 'cancelled', 'missing']);
export const TYPE_FILTERS = Object.freeze(['all', ...FILE_TYPES]);
export const DATE_RANGES = Object.freeze(['any', 'today', 'week', 'month', 'custom']);
const DAY = 24 * 60 * 60 * 1000;
/** Midnight of `time`'s day (local time), in milliseconds. */
export function startOfDay(time) {
  const date = new Date(time);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}
function daysBefore(now, days) {
  const date = new Date(startOfDay(now));
  date.setDate(date.getDate() - days);
  return date.getTime();
}
const inState = (state, wanted) => wanted === 'all' || (wanted === 'active' ? ACTIVE_STATES.includes(state) : state === wanted);
/** Whether every word of `query` is in its name, site or address. */
export function matchesQuery(record, query) {
  const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = [record.name, record.site, record.item.url, record.item.finalUrl].join(' ').toLowerCase();
  return words.every((word) => text.includes(word));
}
/**
 * The downloads that fit: the words searched for (`query`), the `state` and `type` (STATE_FILTERS, TYPE_FILTERS), the
 * `site` ('' any), and when it started (`range`: DATE_RANGES; 'custom': from the day of `from` to that of `to`, either may
 * be 0).
 */
export function filterDownloads(records, { query = '', state = 'all', type = 'all', site = '', range = 'any', from = 0, to = 0 } = {}, now = Date.now()) {
  const earliest = range === 'today' ? startOfDay(now) : range === 'week' ? daysBefore(now, 6) : range === 'month' ? daysBefore(now, 29)
    : range === 'custom' && from ? startOfDay(from) : -Infinity;
  const latest = range === 'custom' && to ? daysBefore(to, -1) : Infinity;
  return records.filter((record) => inState(record.state, state) && (type === 'all' || record.type === type) && (!site || record.site === site)
    && record.started >= earliest && record.started < latest && matchesQuery(record, query));
}

export const SORTS = Object.freeze(['date', 'name', 'size', 'type', 'site']);
export const DIRECTIONS = Object.freeze(['descending', 'ascending']);
export const GROUPS = Object.freeze(['none', 'date', 'type', 'site']);
/** Sorted by `sort` (SORTS) in `direction` (DIRECTIONS); the same ones: the newest first. A new array. */
export function sortDownloads(records, sort = 'date', direction = 'descending', lang = 'en') {
  const collator = new Intl.Collator(lang, { numeric: true, sensitivity: 'base' });
  const sign = direction === 'ascending' ? 1 : -1;
  const by = {
    date: (a, b) => a.started - b.started,
    name: (a, b) => collator.compare(a.name, b.name),
    size: (a, b) => a.size - b.size,
    type: (a, b) => FILE_TYPES.indexOf(a.type) - FILE_TYPES.indexOf(b.type) || collator.compare(a.name, b.name),
    site: (a, b) => (!a.site - !b.site) * sign || collator.compare(a.site, b.site), // (no site last, either way)
  }[sort] || ((a, b) => a.started - b.started);
  return [...records].sort((a, b) => by(a, b) * sign || b.started - a.started || b.id - a.id);
}
/** Which of the date groups it is in: 'today', 'yesterday', 'week' (the last 7 days), 'month' (the last 30), else its month ('2025-03'). */
export function dateGroupOf(started, now = Date.now()) {
  if (started >= startOfDay(now)) return 'today';
  if (started >= daysBefore(now, 1)) return 'yesterday';
  if (started >= daysBefore(now, 6)) return 'week';
  if (started >= daysBefore(now, 29)) return 'month';
  const date = new Date(started);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}
/**
 * The sorted downloads in groups ([{ key, by, value, records }], `by`: GROUPS), each group keeping their order: by date the
 * newest group first (the oldest when sorted by date ascending), by type in FILE_TYPES' order, by site by name (no site last).
 * 'none': one group of them all.
 */
export function groupDownloads(records, by = 'none', { now = Date.now(), sort = 'date', direction = 'descending', lang = 'en' } = {}) {
  if (!GROUPS.includes(by) || by === 'none') return [{ key: 'all', by: 'none', value: '', records }];
  const groups = new Map();
  for (const record of records) {
    const value = by === 'date' ? dateGroupOf(record.started, now) : by === 'type' ? record.type : record.site;
    if (!groups.has(value)) groups.set(value, { key: `${by}:${value}`, by, value, records: [], newest: 0 });
    const group = groups.get(value);
    group.records.push(record);
    group.newest = Math.max(group.newest, record.started);
  }
  const collator = new Intl.Collator(lang, { sensitivity: 'base' });
  const order = {
    date: (a, b) => (sort === 'date' && direction === 'ascending' ? a.newest - b.newest : b.newest - a.newest),
    type: (a, b) => FILE_TYPES.indexOf(a.value) - FILE_TYPES.indexOf(b.value),
    site: (a, b) => (!a.value - !b.value) || collator.compare(a.value, b.value),
  }[by];
  return [...groups.values()].sort(order).map(({ newest, ...group }) => group);
}

// ------------------------------------------------------------------------------------------------- speed, time left
/**
 * How fast each download goes, smoothed (an average that halves the weight of what came `halfLife` milliseconds ago), so
 * the speed and the time left don't jump about. sample(id, bytes, at) -> bytes per second; forget(id) once it stops.
 */
export function createSpeedTracker({ halfLife = 2000 } = {}) {
  const samples = new Map();
  return {
    sample(id, bytes, at) {
      const last = samples.get(id);
      if (!last || bytes < last.bytes) { samples.set(id, { bytes, at, speed: 0 }); return 0; }
      const elapsed = at - last.at;
      if (elapsed <= 0) return last.speed;
      const now = ((bytes - last.bytes) * 1000) / elapsed;
      const weight = 1 - Math.pow(0.5, elapsed / halfLife);
      last.speed = last.speed ? last.speed + (now - last.speed) * weight : now;
      last.bytes = bytes;
      last.at = at;
      return last.speed;
    },
    speed: (id) => (samples.has(id) ? samples.get(id).speed : 0),
    forget: (id) => { samples.delete(id); },
    ids: () => [...samples.keys()],
  };
}
/** Seconds it has left at `speed` bytes a second; null when that can't be said. */
export function secondsLeft(record, speed) {
  if (!record.total || !(speed > 0) || record.state !== 'running') return null;
  return Math.max(0, (record.total - record.received) / speed);
}

/**
 * What the page's header says: { active (running or paused), running, speed (bytes a second, of them all), received, total,
 * fraction (of those whose size is known; -1 none), todayCount, todayBytes, diskCount, diskBytes (the finished files still
 * there) }.
 */
export function summarize(records, { now = Date.now(), speedOf = () => 0 } = {}) {
  const midnight = startOfDay(now);
  const out = { active: 0, running: 0, speed: 0, received: 0, total: 0, fraction: -1, todayCount: 0, todayBytes: 0, diskCount: 0, diskBytes: 0 };
  for (const record of records) {
    if (ACTIVE_STATES.includes(record.state)) {
      out.active++;
      if (record.state === 'running') { out.running++; out.speed += speedOf(record.id) || 0; }
      if (record.total) { out.received += record.received; out.total += record.total; }
    }
    if (record.started >= midnight) { out.todayCount++; out.todayBytes += record.state === 'done' || record.state === 'missing' ? record.size : record.received; }
    if (record.state === 'done') { out.diskCount++; out.diskBytes += record.size; }
  }
  if (out.total) out.fraction = Math.min(1, out.received / out.total);
  return out;
}

// ----------------------------------------------------------------------------------------------------------- rules
export const RULE_CONDITIONS = Object.freeze(['type', 'site', 'name', 'url']);
export const CONFLICT_ACTIONS = Object.freeze(['uniquify', 'overwrite', 'prompt']);
export const RULE_TOKENS = Object.freeze(['name', 'extension', 'site', 'type', 'date', 'time', 'year', 'month', 'day']);
export const RULES_MAX = 100;
const text = (value, most) => (typeof value === 'string' ? value.slice(0, most) : '');
/** The rules kept (KEY.DOWNLOAD_RULES' `rules`), each one valid: { id, enabled, when, value, folder, rename, conflict }. */
export function cleanRules(raw) {
  const list = raw && Array.isArray(raw.rules) ? raw.rules : Array.isArray(raw) ? raw : [];
  const seen = new Set();
  return list.filter((rule) => rule && typeof rule === 'object').map((rule, index) => {
    let id = text(rule.id, 40) || `rule-${index}`;
    while (seen.has(id)) id += '-';
    seen.add(id);
    return {
      id, enabled: rule.enabled !== false, when: RULE_CONDITIONS.includes(rule.when) ? rule.when : 'type', value: text(rule.value, 500),
      folder: text(rule.folder, 300), rename: text(rule.rename, 300), conflict: CONFLICT_ACTIONS.includes(rule.conflict) ? rule.conflict : 'uniquify',
    };
  }).slice(0, RULES_MAX);
}
/** `pattern` as a regular expression (case aside), or null when it isn't one. */
export function regexOf(pattern) {
  if (!pattern) return null;
  try { return new RegExp(pattern, 'i'); } catch { return null; }
}
/** Whether `rule` takes this download ({ filename, url, finalUrl, referrer, mime }: what the browser says as it starts). */
export function ruleMatches(rule, download) {
  if (!rule.enabled || !rule.value.trim()) return false;
  if (rule.when === 'type') return typeOf(download) === rule.value;
  if (rule.when === 'site') {
    const wanted = rule.value.trim().toLowerCase().replace(/^(https?:\/\/)?(www\.)?/, '').replace(/\/.*$/, '');
    const site = siteOf(download);
    return !!site && (site === wanted || site.endsWith('.' + wanted));
  }
  const pattern = regexOf(rule.value);
  if (!pattern) return false;
  return pattern.test(rule.when === 'name' ? fileNameOf(download.filename) || downloadName(download) : download.finalUrl || download.url || '');
}
/** The first rule that takes it, or null. */
export const findRule = (rules, download) => rules.find((rule) => ruleMatches(rule, download)) || null;

const two = (number) => String(number).padStart(2, '0');
/** `pattern` with its tokens ({name}, {site}, {date}...: RULE_TOKENS) filled in for this download. */
export function fillPattern(pattern, download, now = new Date()) {
  const fileName = fileNameOf(download.filename) || downloadName(download);
  const extension = extensionOf(fileName);
  const date = new Date(now);
  const values = {
    name: extension ? fileName.slice(0, -extension.length - 1) : fileName, extension, site: siteOf(download) || 'unknown', type: typeOf(download),
    date: `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`, time: `${two(date.getHours())}-${two(date.getMinutes())}-${two(date.getSeconds())}`,
    year: String(date.getFullYear()), month: two(date.getMonth() + 1), day: two(date.getDate()),
  };
  return String(pattern || '').replace(/\{(\w+)\}/g, (whole, token) => (token in values ? values[token].replace(/[\\/]/g, '_') : whole));
}
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;
/**
 * A path the browser takes inside the Downloads folder: relative, no "..", no characters Windows refuses, no part ending in
 * a dot or a space, none named as a device (CON, NUL...). '' when nothing is left.
 */
export function sanitizePath(path) {
  return String(path || '').split(/[\\/]+/)
    .map((part) => part.replace(/[<>:"|?*\u0000-\u001f]/g, '_').trim().replace(/[. ]+$/, '').replace(/^\.+/, '').slice(0, 120))
    .filter((part) => part && part !== '..')
    .map((part) => (RESERVED.test(part) ? '_' + part : part))
    .join('/');
}
/**
 * Where the first rule that takes this download saves it: { filename (inside Downloads), conflictAction, rule }; null when
 * no rule does (the browser chooses). A rule's name without {extension} keeps the file's own.
 */
export function routeDownload(rules, download, now = new Date()) {
  const rule = findRule(rules, download);
  if (!rule) return null;
  const original = fileNameOf(download.filename) || downloadName(download) || 'download';
  const extension = extensionOf(original);
  let name = rule.rename.trim() ? fillPattern(rule.rename.trim(), download, now) : original;
  if (rule.rename.trim() && extension && !rule.rename.includes('{extension}')) name += '.' + extension;
  const folder = sanitizePath(fillPattern(rule.folder, download, now));
  const file = sanitizePath(name.replace(/[\\/]/g, '_')) || sanitizePath(original) || 'download';
  return { filename: folder ? `${folder}/${file}` : file, conflictAction: rule.conflict, rule };
}

// Settings -> Downloads -> Folders: without a rule of their own, downloads go into a folder of Downloads named for their type
// (Videos, Images...; those of no known type stay in Downloads itself), their site, both, or the day.
export const FOLDER_MODES = Object.freeze(['off', 'type', 'site', 'typeSite', 'siteType', 'date']);
export const TYPE_FOLDERS = Object.freeze({ video: 'Videos', audio: 'Audio', image: 'Images', document: 'Documents', archive: 'Archives', program: 'Programs', code: 'Code', other: '' });
/** The folder (inside Downloads) `mode` puts this download in ('' for none). */
export function folderFor(mode, download, now = new Date()) {
  const type = TYPE_FOLDERS[typeOf(download)] || '';
  const site = siteOf(download) || '';
  const parts = { type: [type], site: [site], typeSite: [type, site], siteType: [site, type], date: [fillPattern('{date}', download, now)] }[mode] || [];
  return sanitizePath(parts.filter(Boolean).join('/'));
}
/**
 * Where this download goes: the first rule that takes it, else the folder `mode` chooses ({ filename, conflictAction,
 * rule: null }), else null (the browser chooses).
 */
export function placeDownload(rules, mode, download, now = new Date()) {
  const routed = routeDownload(rules, download, now);
  if (routed) return routed;
  const folder = mode && mode !== 'off' ? folderFor(mode, download, now) : '';
  if (!folder) return null;
  const name = sanitizePath((fileNameOf(download.filename) || downloadName(download) || 'download').replace(/[\\/]/g, '_')) || 'download';
  return { filename: `${folder}/${name}`, conflictAction: 'uniquify', rule: null };
}

// --------------------------------------------------------------------------------------------------- the toolbar icon
/** A local path as a file: address ("C:\a b\c.pdf" -> "file:///C:/a%20b/c.pdf", "\\server\share\x" -> "file://server/share/x"). */
export function fileUrlOf(path) {
  const slashed = String(path || '').replace(/\\/g, '/');
  if (!slashed) return '';
  const unc = slashed.startsWith('//');
  const parts = slashed.replace(/^\/+/, '').split('/').map((part, index) => (index === 0 && /^[A-Za-z]:$/.test(part) ? part : encodeURIComponent(part)));
  return unc ? `file://${parts.join('/')}` : `file:///${parts.join('/')}`;
}
// What the browser shows in a tab itself (opening a finished one of these is safe: nothing runs). Never pages or SVG.
const VIEWABLE = new Set('pdf txt json log xml csv md srt vtt jpg jpeg png gif webp avif bmp ico mp4 webm ogv m4v mp3 m4a ogg oga opus wav flac weba'.split(' '));
/** Whether a finished file of this name opens in a browser tab (Settings -> Downloads: "Open when done"). */
export const opensInBrowser = (name) => VIEWABLE.has(extensionOf(name));
/**
 * The toolbar icon with a progress ring round it: `icon` (an image) a little smaller in the middle, the ring's track, and
 * `fraction` (0 to 1) of it in `color` from the top, clockwise; a quarter of it when the size isn't known (fraction < 0).
 */
export function drawProgressRing(context, size, fraction, { icon = null, color = '#1a73e8', track = 'rgba(128, 128, 128, 0.35)' } = {}) {
  const line = Math.max(2, Math.round(size / 8)), center = size / 2, radius = (size - line) / 2;
  context.clearRect(0, 0, size, size);
  if (icon) {
    const inner = size - line * 2 - 1;
    context.drawImage(icon, (size - inner) / 2, (size - inner) / 2, inner, inner);
  }
  context.lineWidth = line;
  context.lineCap = 'round';
  context.strokeStyle = track;
  context.beginPath();
  context.arc(center, center, radius, 0, Math.PI * 2);
  context.stroke();
  const share = fraction < 0 ? 0.25 : Math.min(1, fraction);
  if (share <= 0) return;
  context.strokeStyle = color;
  context.beginPath();
  context.arc(center, center, radius, -Math.PI / 2, -Math.PI / 2 + share * Math.PI * 2);
  context.stroke();
}

// ------------------------------------------------------------------------------------------------------- settings
export const DOWNLOAD_VIEWS = Object.freeze(['list', 'grid']);
export const DOWNLOAD_DENSITIES = Object.freeze(['comfortable', 'compact']);
export const DOWNLOAD_COLUMNS = Object.freeze(['site', 'size', 'date', 'type']);
export const DOWNLOAD_FORGET_DAYS = Object.freeze([0, 1, 7, 30, 90]);
export const AUTO_OPEN_TYPES = Object.freeze(['image', 'video', 'audio', 'document']);
export const TOAST_EVENT_CHOICES = Object.freeze(['started', 'finished', 'failed', 'interrupted', 'resumed', 'scheduled']);
export const TOAST_SCOPES = Object.freeze(['all', 'own']);
export const RETRY_LIMITS = Object.freeze([3, 5, 10, 20]);
export const QUEUE_LIMITS = Object.freeze([0, 1, 2, 3, 4, 6, 8]);
export const TURBO_CONNECTIONS = Object.freeze([2, 4, 8, 16]);
export const TURBO_MIN_SIZES = Object.freeze([0, 1, 5, 20, 100]); // MB
export const SPEED_LIMITS = Object.freeze([0, 256, 512, 1024, 2048, 5120, 10240]); // KB/s
export const AFTER_ACTIONS = Object.freeze(['show', 'notify', 'copy', 'close']);
export const QUEUE_DONE_ACTIONS = Object.freeze(['nothing', 'toast', 'notify', 'sound']);
// A stream's tracks chosen by default (the media downloader's picker): the sound's language ('': the stream's own default, 'ui':
// the interface's), the subtitles' languages, the largest picture (0: the best); a live recording's start and limits.
export const STREAM_LANGUAGES = Object.freeze(['en', 'es', 'fr', 'de', 'it', 'pt', 'ru', 'el', 'ar', 'he', 'ro', 'ja', 'ko', 'zh', 'hi', 'tr', 'pl', 'nl', 'uk', 'sv']);
export const AUDIO_LANGUAGES = Object.freeze(['', 'ui', ...STREAM_LANGUAGES]);
export const SUBTITLE_LANGUAGES = Object.freeze(['ui', ...STREAM_LANGUAGES]);
export const MAX_HEIGHTS = Object.freeze([0, 2160, 1440, 1080, 720, 480, 360]);
export const RECORD_STARTS = Object.freeze(['now', 'rewind']);
export const RECORD_MINUTES = Object.freeze([0, 15, 30, 60, 120, 240]);
export const RECORD_SIZES = Object.freeze([0, 500, 1000, 2000, 4000, 8000]); // MB
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
/** The manager's settings (KEY.PREFERENCES, store.js keeps them with the rest), each valid, a default for each missing. */
export function downloadPreferences(raw = {}) {
  const on = (value) => value !== false;
  const one = (value, choices, fallback = choices[0]) => (choices.includes(value) ? value : fallback);
  const some = (value, choices, fallback) => (Array.isArray(value) ? choices.filter((choice) => value.includes(choice)) : fallback);
  return {
    downloadView: one(raw.downloadView, DOWNLOAD_VIEWS), // the list, or a grid of big pictures
    downloadDensity: one(raw.downloadDensity, DOWNLOAD_DENSITIES), // the room in the list's rows
    downloadColumns: some(raw.downloadColumns, DOWNLOAD_COLUMNS, ['site', 'size', 'date']), // what the list shows besides the name
    downloadSort: one(raw.downloadSort, SORTS), downloadSortDirection: one(raw.downloadSortDirection, DIRECTIONS), // the order it opens in
    downloadGroup: GROUPS.includes(raw.downloadGroup) ? raw.downloadGroup : 'date', // ...and its groups
    downloadPreviews: on(raw.downloadPreviews), // pictures' own thumbnails instead of their file type's icon
    downloadBadge: on(raw.downloadBadge), // the toolbar icon's badge counts the running downloads (instead of the tabs) while they run
    downloadRing: on(raw.downloadRing), // ...and a progress ring round the toolbar icon
    downloadIndicator: on(raw.downloadIndicator), // ...and a ring in the switcher's header
    downloadSound: raw.downloadSound === true, // a chime when a download finishes
    downloadToast: raw.downloadToast === true, // a note on the page you are on when a download finishes
    downloadAutoOpen: some(raw.downloadAutoOpen, AUTO_OPEN_TYPES, []), // these types open in a tab when they finish (Chrome, with access to files)
    downloadForgetDays: DOWNLOAD_FORGET_DAYS.includes(raw.downloadForgetDays) ? raw.downloadForgetDays : 0, // finished downloads leave the list after this many days (0: never; the files stay)
    downloadConfirmDelete: on(raw.downloadConfirmDelete), // ask before a file is deleted from the disk
    downloadHideBrowserBar: raw.downloadHideBrowserBar === true, // hide Chrome's own downloads bubble
    downloadToastEvents: some(raw.downloadToastEvents, TOAST_EVENT_CHOICES, ['finished', 'failed', 'interrupted']), // which moments of a download the note tells
    downloadToastScope: one(raw.downloadToastScope, TOAST_SCOPES), // ...of every download, or only of those the extension starts
    downloadAutoResume: on(raw.downloadAutoResume), // a download a network error broke resumes on its own (and when the connection is back)
    downloadRetryLimit: one(raw.downloadRetryLimit, RETRY_LIMITS, 5), // ...trying this many times
    downloadQueueLimit: one(raw.downloadQueueLimit, QUEUE_LIMITS, 3), // planned and queued downloads run this many at once (0: all)
    downloadWindow: raw.downloadWindow === true, // ...and start only between these times
    downloadWindowFrom: TIME.test(raw.downloadWindowFrom) ? raw.downloadWindowFrom : '22:00',
    downloadWindowTo: TIME.test(raw.downloadWindowTo) ? raw.downloadWindowTo : '07:00',
    downloadTurbo: raw.downloadTurbo === true, // the extension's own downloads go in turbo (several connections at once) where the server allows
    downloadTurboConnections: one(raw.downloadTurboConnections, TURBO_CONNECTIONS, 8), // ...at most this many
    downloadTurboMinSize: one(raw.downloadTurboMinSize, TURBO_MIN_SIZES, 5), // ...for files of at least this many MB
    downloadSpeedLimit: one(raw.downloadSpeedLimit, SPEED_LIMITS), // turbo's speed at most (KB/s, 0: no limit)
    downloadFolders: one(raw.downloadFolders, FOLDER_MODES), // downloads no rule takes go into a folder by type, site or day
    downloadAfter: some(raw.downloadAfter, AFTER_ACTIONS, []), // what happens when one finishes
    downloadQueueDone: one(raw.downloadQueueDone, QUEUE_DONE_ACTIONS), // ...and when the last one running finishes
    downloadAudioLanguage: one(raw.downloadAudioLanguage, AUDIO_LANGUAGES), // a stream's sound track in this language when it has one
    downloadSubtitleLanguages: some(raw.downloadSubtitleLanguages, SUBTITLE_LANGUAGES, []), // ...and its subtitles in these
    downloadMaxHeight: one(raw.downloadMaxHeight, MAX_HEIGHTS), // ...and its picture no larger than this (0: the best)
    downloadRecordStart: one(raw.downloadRecordStart, RECORD_STARTS), // a live stream recorded from now, or from as far back as it keeps
    downloadRecordMinutes: one(raw.downloadRecordMinutes, RECORD_MINUTES), // ...stopping after this long (0: when stopped)
    downloadRecordSize: one(raw.downloadRecordSize, RECORD_SIZES), // ...or this many MB (0: no limit)
  };
}
/**
 * The settings as Settings -> Downloads and the download page's Settings show them, in their sections: `kind` 'one' (a
 * list to choose from), 'some' (boxes to tick), 'switch' or 'time' (HH:MM); `chromeOnly`: Firefox can't (download-list.js,
 * switcher.js); `permissions`: a choice that needs an optional permission, asked for as it is ticked.
 */
export const DOWNLOAD_SETTINGS = Object.freeze([
  { section: 'display', settings: [
    { key: 'downloadView', kind: 'one', choices: DOWNLOAD_VIEWS }, { key: 'downloadDensity', kind: 'one', choices: DOWNLOAD_DENSITIES },
    { key: 'downloadColumns', kind: 'some', choices: DOWNLOAD_COLUMNS }, { key: 'downloadSort', kind: 'one', choices: SORTS },
    { key: 'downloadSortDirection', kind: 'one', choices: DIRECTIONS }, { key: 'downloadGroup', kind: 'one', choices: GROUPS },
    { key: 'downloadPreviews', kind: 'switch' },
  ] },
  { section: 'toolbar', settings: [{ key: 'downloadBadge', kind: 'switch' }, { key: 'downloadRing', kind: 'switch' }, { key: 'downloadIndicator', kind: 'switch' }] },
  { section: 'notes', settings: [
    { key: 'downloadToast', kind: 'switch' }, { key: 'downloadToastEvents', kind: 'some', choices: TOAST_EVENT_CHOICES }, { key: 'downloadToastScope', kind: 'one', choices: TOAST_SCOPES },
  ] },
  { section: 'finished', settings: [
    { key: 'downloadSound', kind: 'switch' }, { key: 'downloadAutoOpen', kind: 'some', choices: AUTO_OPEN_TYPES, chromeOnly: true },
    { key: 'downloadAfter', kind: 'some', choices: AFTER_ACTIONS, permissions: { notify: 'notifications' } },
    { key: 'downloadQueueDone', kind: 'one', choices: QUEUE_DONE_ACTIONS, permissions: { notify: 'notifications' } },
  ] },
  { section: 'resume', settings: [{ key: 'downloadAutoResume', kind: 'switch' }, { key: 'downloadRetryLimit', kind: 'one', choices: RETRY_LIMITS }] },
  { section: 'queue', settings: [
    { key: 'downloadQueueLimit', kind: 'one', choices: QUEUE_LIMITS }, { key: 'downloadWindow', kind: 'switch' },
    { key: 'downloadWindowFrom', kind: 'time' }, { key: 'downloadWindowTo', kind: 'time' },
  ] },
  { section: 'turbo', settings: [
    { key: 'downloadTurbo', kind: 'switch' }, { key: 'downloadTurboConnections', kind: 'one', choices: TURBO_CONNECTIONS },
    { key: 'downloadTurboMinSize', kind: 'one', choices: TURBO_MIN_SIZES }, { key: 'downloadSpeedLimit', kind: 'one', choices: SPEED_LIMITS },
  ] },
  { section: 'folders', settings: [{ key: 'downloadFolders', kind: 'one', choices: FOLDER_MODES }] },
  { section: 'streams', settings: [
    { key: 'downloadAudioLanguage', kind: 'one', choices: AUDIO_LANGUAGES }, { key: 'downloadSubtitleLanguages', kind: 'some', choices: SUBTITLE_LANGUAGES },
    { key: 'downloadMaxHeight', kind: 'one', choices: MAX_HEIGHTS }, { key: 'downloadRecordStart', kind: 'one', choices: RECORD_STARTS },
    { key: 'downloadRecordMinutes', kind: 'one', choices: RECORD_MINUTES }, { key: 'downloadRecordSize', kind: 'one', choices: RECORD_SIZES },
  ] },
  { section: 'list', settings: [
    { key: 'downloadForgetDays', kind: 'one', choices: DOWNLOAD_FORGET_DAYS }, { key: 'downloadConfirmDelete', kind: 'switch' },
    { key: 'downloadHideBrowserBar', kind: 'switch', chromeOnly: true },
  ] },
]);
