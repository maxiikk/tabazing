// The network inspector's logic (network.js is its page): what a captured request is, its kind and its status, sizes,
// times and speeds as text, the filter box's syntax, sorting by several columns, the waterfall's arithmetic, copying a request
// as cURL, PowerShell or fetch, HAR files (export and import), headers and other properties as text, cookies and payloads,
// what a net::ERR_ code means, and the response viewer's pretty-printing and colouring. Nothing here touches the page or the
// browser: the page feeds it what chrome.webRequest (and, when asked, the page's own hook: networkHook) says.

// ------------------------------------------------------------------------------------------------------------ records

/** A new request as webRequest's onBeforeRequest describes it (`details`): everything else is filled in as it goes. */
export function createRecord(details, id = String(details.requestId)) {
  return {
    id,
    requestId: String(details.requestId ?? id),
    url: String(details.url || ''),
    method: String(details.method || 'GET').toUpperCase(),
    resourceType: String(details.type || 'other'),
    frameId: details.frameId ?? 0,
    parentFrameId: details.parentFrameId ?? -1,
    initiator: details.initiator || details.originUrl || '',
    documentUrl: details.documentUrl || '',
    thirdParty: typeof details.thirdParty === 'boolean' ? details.thirdParty : null,
    startTime: Number(details.timeStamp) || Date.now(),
    sendTime: null,
    responseTime: null,
    endTime: null,
    status: 0,
    statusText: '',
    protocol: '',
    ip: '',
    fromCache: false,
    cache: '',
    requestHeaders: [],
    responseHeaders: [],
    requestBody: requestBodyOf(details.requestBody),
    redirectUrl: '',
    error: '',
    transferSize: null,
    resourceSize: null,
    timing: null,
    timed: false,
    priority: '',
    responseBody: null,
    messages: [],
    stack: '',
    imported: false,
    refetched: false,
    finished: false,
  };
}

// webRequest's requestBody ({ formData } or { raw: [{ bytes }] }) as { text, form }: form fields as [name, value] pairs.
function requestBodyOf(body) {
  if (!body || typeof body !== 'object') return null;
  if (body.formData && typeof body.formData === 'object') {
    const form = [];
    for (const [name, values] of Object.entries(body.formData)) for (const value of [].concat(values)) form.push([name, String(value)]);
    return { text: form.map(([name, value]) => `${encodeURIComponent(name)}=${encodeURIComponent(value)}`).join('&'), form };
  }
  if (Array.isArray(body.raw)) {
    const parts = [];
    for (const part of body.raw) {
      if (part && part.bytes) parts.push(new TextDecoder('utf-8', { fatal: false }).decode(part.bytes));
      else if (part && part.file) parts.push(`[${part.file}]`);
    }
    return parts.length ? { text: parts.join(''), form: null } : null;
  }
  return null;
}

/** The value of the header `name` (any case) in `headers` ([{ name, value }]), or ''. Several: joined as the header says. */
export function headerValue(headers, name) {
  const wanted = name.toLowerCase();
  const values = (headers || []).filter((header) => String(header.name).toLowerCase() === wanted).map((header) => String(header.value ?? ''));
  return values.join(wanted === 'set-cookie' ? '\n' : ', ');
}
/** webRequest's headers ({ name, value | binaryValue }) as [{ name, value }]. */
export function cleanHeaders(headers) {
  return (Array.isArray(headers) ? headers : []).map((header) => ({
    name: String(header.name ?? ''),
    value: header.value !== undefined ? String(header.value) : header.binaryValue ? String.fromCharCode(...header.binaryValue) : '',
  }));
}

/** The address split for the Name column: { name (its last part, with the query), path, host }. */
export function nameOf(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'data:' || parsed.protocol === 'blob:') return { name: url.slice(0, 64), path: '', host: parsed.protocol.slice(0, -1) };
    const parts = parsed.pathname.split('/').filter(Boolean);
    const last = parts.length ? decodeSafely(parts[parts.length - 1]) + (parsed.pathname.endsWith('/') ? '/' : '') : parsed.host;
    return { name: last + parsed.search, path: decodeSafely(parsed.pathname) + parsed.search, host: parsed.host };
  } catch {
    return { name: String(url), path: '', host: '' };
  }
}
function decodeSafely(text) { try { return decodeURIComponent(text); } catch { return text; } }
export function hostOf(url) { try { return new URL(url).hostname.toLowerCase(); } catch { return ''; } }

/** The media type of a response (its Content-Type without parameters), lower case, or ''. */
export const mimeTypeOf = (record) => (record.mimeType || headerValue(record.responseHeaders, 'content-type').split(';')[0]).trim().toLowerCase();

// ------------------------------------------------------------------------------------------------------------- kinds

/** The type chips, in order ('all' first). */
export const NETWORK_KINDS = Object.freeze(['fetch', 'document', 'stylesheet', 'script', 'font', 'image', 'media', 'manifest', 'websocket', 'wasm', 'other']);
const KIND_OF_TYPE = {
  main_frame: 'document', sub_frame: 'document', stylesheet: 'stylesheet', script: 'script', font: 'font', image: 'image', imageset: 'image',
  media: 'media', object: 'other', xmlhttprequest: 'fetch', ping: 'fetch', beacon: 'fetch', csp_report: 'other', websocket: 'websocket',
  web_manifest: 'manifest', xslt: 'other', xml_dtd: 'other', speculative: 'other', webbundle: 'other', webtransport: 'other', other: 'other',
};
/** The kind of a request: one of NETWORK_KINDS (WebAssembly and manifests are told by their media type too). */
export function kindOf(record) {
  const mime = mimeTypeOf(record);
  if (mime === 'application/wasm' || /\.wasm(?:$|[?#])/i.test(record.url)) return 'wasm';
  if (mime === 'application/manifest+json') return 'manifest';
  const kind = KIND_OF_TYPE[record.resourceType] || 'other';
  if (kind === 'other' && /^(?:audio|video)\//.test(mime)) return 'media';
  if (kind === 'other' && mime.startsWith('font/')) return 'font';
  return kind;
}

/** What a status looks like (the row's colour and its word for screen readers): pending, failed, cached, success, redirect, client, server, informational. */
export function statusClass(record) {
  if (record.error) return 'failed';
  if (!record.status) return record.finished ? 'failed' : 'pending';
  if (record.status >= 500) return 'server';
  if (record.status >= 400) return 'client';
  if (record.status >= 300) return record.status === 304 ? 'cached' : 'redirect';
  if (record.status >= 200) return record.fromCache || record.cache ? 'cached' : 'success';
  return 'informational';
}
const REASONS = {
  100: 'Continue', 101: 'Switching Protocols', 103: 'Early Hints', 200: 'OK', 201: 'Created', 202: 'Accepted', 203: 'Non-Authoritative Information',
  204: 'No Content', 205: 'Reset Content', 206: 'Partial Content', 300: 'Multiple Choices', 301: 'Moved Permanently', 302: 'Found', 303: 'See Other',
  304: 'Not Modified', 307: 'Temporary Redirect', 308: 'Permanent Redirect', 400: 'Bad Request', 401: 'Unauthorized', 402: 'Payment Required',
  403: 'Forbidden', 404: 'Not Found', 405: 'Method Not Allowed', 406: 'Not Acceptable', 407: 'Proxy Authentication Required', 408: 'Request Timeout',
  409: 'Conflict', 410: 'Gone', 411: 'Length Required', 412: 'Precondition Failed', 413: 'Content Too Large', 414: 'URI Too Long',
  415: 'Unsupported Media Type', 416: 'Range Not Satisfiable', 417: 'Expectation Failed', 418: 'I’m a teapot', 421: 'Misdirected Request',
  422: 'Unprocessable Content', 423: 'Locked', 424: 'Failed Dependency', 425: 'Too Early', 426: 'Upgrade Required', 428: 'Precondition Required',
  429: 'Too Many Requests', 431: 'Request Header Fields Too Large', 451: 'Unavailable For Legal Reasons', 500: 'Internal Server Error',
  501: 'Not Implemented', 502: 'Bad Gateway', 503: 'Service Unavailable', 504: 'Gateway Timeout', 505: 'HTTP Version Not Supported',
  507: 'Insufficient Storage', 508: 'Loop Detected', 511: 'Network Authentication Required',
};
/** HTTP's reason phrase for `status` (as servers send it, in English; HTTP/2 and 3 send none), or ''. */
export const reasonOf = (status) => REASONS[status] || '';
/** webRequest's statusLine ("HTTP/1.1 404 Not Found") as { protocol: 'http/1.1', text: 'Not Found' }. */
export function parseStatusLine(line) {
  const match = /^(\S+)\s+\d{3}\s*(.*)$/.exec(String(line || '').trim());
  return match ? { protocol: match[1].toLowerCase(), text: match[2] } : { protocol: '', text: '' };
}

// -------------------------------------------------------------------------------------------- sizes, times and speed

/** The bytes moved over the network (headers and body) when known, else the body's size, else null. */
export const sizeOf = (record) => record.transferSize ?? record.resourceSize ?? null;
/** How long it took, in milliseconds (a running one: until `now`), or null. */
export function durationOf(record, now = Date.now()) {
  const end = record.endTime ?? (record.finished ? null : now);
  return end === null || !Number.isFinite(record.startTime) ? null : Math.max(0, end - record.startTime);
}
/** Bytes per second while it downloaded (from sending it to its end), or null. */
export function speedOf(record) {
  const bytes = sizeOf(record);
  const from = record.sendTime ?? record.startTime;
  if (!bytes || record.endTime === null || record.endTime === undefined || !Number.isFinite(from)) return null;
  const seconds = (record.endTime - from) / 1000;
  return seconds > 0 ? bytes / seconds : null;
}

const numberFormats = new Map();
const formatNumber = (value, locale, options) => {
  const key = locale + JSON.stringify(options);
  if (!numberFormats.has(key)) numberFormats.set(key, new Intl.NumberFormat(locale, options));
  return numberFormats.get(key).format(value);
};
const DECIMAL_UNITS = ['byte', 'kilobyte', 'megabyte', 'gigabyte'];
const BINARY_UNITS = ['B', 'KiB', 'MiB', 'GiB'];
/** A size as text: `units` 'decimal' (kB, 1000) or 'binary' (KiB, 1024). null: '—'. */
export function formatSize(bytes, units = 'decimal', locale = 'en') {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return '—';
  const base = units === 'binary' ? 1024 : 1000;
  let value = Math.max(0, bytes), step = 0;
  while (value >= base && step < 3) { value /= base; step++; }
  const digits = step === 0 ? 0 : value < 10 ? 1 : 0;
  if (units === 'binary') return `${formatNumber(value, locale, { maximumFractionDigits: digits })} ${BINARY_UNITS[step]}`;
  return formatNumber(value, locale, { style: 'unit', unit: DECIMAL_UNITS[step], unitDisplay: 'short', maximumFractionDigits: digits });
}
/** A time as text: `format` 'auto' (ms below a second, else s), 'milliseconds' or 'seconds'. null: '—'. */
export function formatDuration(milliseconds, format = 'auto', locale = 'en') {
  if (milliseconds === null || milliseconds === undefined || !Number.isFinite(milliseconds)) return '—';
  const inSeconds = format === 'seconds' || (format === 'auto' && milliseconds >= 1000);
  if (inSeconds) return formatNumber(milliseconds / 1000, locale, { style: 'unit', unit: 'second', unitDisplay: 'short', maximumFractionDigits: milliseconds >= 10000 ? 1 : 2 });
  return formatNumber(milliseconds, locale, { style: 'unit', unit: 'millisecond', unitDisplay: 'short', maximumFractionDigits: milliseconds < 10 ? 1 : 0 });
}
/** A speed (bytes per second) as text, in the size units chosen. null: '—'. */
export function formatSpeed(bytesPerSecond, units = 'decimal', locale = 'en') {
  if (bytesPerSecond === null || bytesPerSecond === undefined || !Number.isFinite(bytesPerSecond)) return '—';
  const base = units === 'binary' ? 1024 : 1000;
  let value = Math.max(0, bytesPerSecond), step = 0;
  while (value >= base && step < 3) { value /= base; step++; }
  const digits = value < 10 && step > 0 ? 1 : 0;
  if (units === 'binary') return `${formatNumber(value, locale, { maximumFractionDigits: digits })} ${BINARY_UNITS[step]}/s`;
  return formatNumber(value, locale, { style: 'unit', unit: DECIMAL_UNITS[step] + '-per-second', unitDisplay: 'short', maximumFractionDigits: digits });
}
/** "100k", "1.5M", "2048": bytes (k = 1024, as DevTools), or NaN. */
export function parseSize(text) {
  const match = /^(\d+(?:\.\d+)?)\s*([kmg]?)i?b?$/i.exec(String(text).trim());
  if (!match) return NaN;
  return Number(match[1]) * 1024 ** ['', 'k', 'm', 'g'].indexOf(match[2].toLowerCase());
}

// ---------------------------------------------------------------------------------------------------------- filters

/** The words the filter box knows before a colon (as DevTools'). */
export const FILTER_KEYS = Object.freeze(['domain', 'has-request-header', 'has-response-header', 'is', 'larger-than', 'smaller-than', 'method', 'mime-type',
  'priority', 'protocol', 'remote-address', 'resource-type', 'scheme', 'set-cookie-name', 'cookie-name', 'status-code', 'url']);
/** The values of is: */
export const FILTER_IS = Object.freeze(['from-cache', 'running', 'failed', 'redirect', 'third-party']);

/**
 * The filter box's text as its parts: [{ key ('' for plain text), value, negate, regex }]. Words are separated by spaces
 * ("quotes" keep spaces in one); `key:value` (FILTER_KEYS) matches that property; `-` before a part matches the opposite;
 * `/…/` is a regular expression on the address. An invalid one is { invalid: true } and matches nothing.
 */
export function parseFilter(text) {
  const parts = [];
  const source = String(text || '');
  let i = 0;
  while (i < source.length) {
    while (i < source.length && /\s/.test(source[i])) i++;
    if (i >= source.length) break;
    let negate = false;
    if (source[i] === '-' && i + 1 < source.length && !/\s/.test(source[i + 1])) { negate = true; i++; }
    if (source[i] === '/') {
      let end = i + 1;
      while (end < source.length && !(source[end] === '/' && source[end - 1] !== '\\' && (end + 1 === source.length || /\s/.test(source[end + 1])))) end++;
      if (end < source.length) {
        const pattern = source.slice(i + 1, end);
        i = end + 1;
        try { parts.push({ key: '', value: pattern, negate, regex: new RegExp(pattern, 'i') }); } catch { parts.push({ key: '', value: pattern, negate, regex: null, invalid: true }); }
        continue;
      }
    }
    let word = '';
    while (i < source.length && !/\s/.test(source[i])) {
      if (source[i] === '"') {
        const close = source.indexOf('"', i + 1);
        const end = close < 0 ? source.length : close;
        word += source.slice(i + 1, end);
        i = end + 1;
      } else word += source[i++];
    }
    const colon = word.indexOf(':');
    const key = colon > 0 ? word.slice(0, colon).toLowerCase() : '';
    if (key && FILTER_KEYS.includes(key)) parts.push({ key, value: word.slice(colon + 1), negate, regex: null });
    else if (word) parts.push({ key: '', value: word, negate, regex: null });
  }
  return parts;
}

// A wildcard pattern (* for any text) as a whole-text regular expression.
function wildcard(pattern) {
  return new RegExp('^' + String(pattern).split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$', 'i');
}
/** The site a host belongs to (its last two labels, or three under a country's own second level: example.co.uk). */
export function siteOf(host) {
  const labels = String(host).toLowerCase().split('.').filter(Boolean);
  if (labels.length <= 2 || /^\d+$/.test(labels[labels.length - 1])) return labels.join('.');
  const second = labels[labels.length - 2];
  const take = labels[labels.length - 1].length === 2 && ['co', 'com', 'org', 'net', 'ac', 'gov', 'edu', 'ne', 'or', 'go'].includes(second) ? 3 : 2;
  return labels.slice(-take).join('.');
}
/** Is the request to another site than the page's (`pageUrl`)? Firefox says so itself (thirdParty). */
export function isThirdParty(record, pageUrl) {
  if (typeof record.thirdParty === 'boolean') return record.thirdParty;
  const host = hostOf(record.url), page = hostOf(pageUrl);
  return !!host && !!page && siteOf(host) !== siteOf(page);
}
/** The names of the cookies a request sent, and of those its response set. */
export const cookieNames = (record) => parseCookies(headerValue(record.requestHeaders, 'cookie')).map((cookie) => cookie.name);
export const setCookieNames = (record) => responseCookies(record).map((cookie) => cookie.name);

function matchesPart(record, part, context) {
  const value = part.value;
  const text = value.toLowerCase();
  switch (part.key) {
    case '': return part.invalid ? false : part.regex ? part.regex.test(record.url) : record.url.toLowerCase().includes(text);
    case 'url': return record.url.toLowerCase().includes(text);
    case 'domain': return wildcard(value).test(hostOf(record.url)) || (value.startsWith('*.') && hostOf(record.url) === text.slice(2));
    case 'status-code': return /[x*]/i.test(value) ? wildcard(value.replace(/x/gi, '*')).test(String(record.status)) : String(record.status) === value;
    case 'method': return record.method === value.toUpperCase();
    case 'mime-type': return wildcard(value).test(mimeTypeOf(record));
    case 'larger-than': { const bytes = parseSize(value); return Number.isFinite(bytes) && (sizeOf(record) ?? -1) > bytes; }
    case 'smaller-than': { const bytes = parseSize(value); return Number.isFinite(bytes) && sizeOf(record) !== null && sizeOf(record) < bytes; }
    case 'has-response-header': return record.responseHeaders.some((header) => header.name.toLowerCase() === text);
    case 'has-request-header': return record.requestHeaders.some((header) => header.name.toLowerCase() === text);
    case 'scheme': try { return new URL(record.url).protocol === text + ':'; } catch { return false; }
    case 'resource-type': return kindOf(record) === text || record.resourceType === text;
    case 'priority': return record.priority.toLowerCase() === text;
    case 'protocol': return record.protocol.toLowerCase() === text;
    case 'remote-address': return record.ip.toLowerCase().includes(text);
    case 'cookie-name': return cookieNames(record).includes(value);
    case 'set-cookie-name': return setCookieNames(record).includes(value);
    case 'is':
      if (text === 'from-cache') return !!(record.fromCache || record.cache);
      if (text === 'running') return !record.finished;
      if (text === 'failed') return statusClass(record) === 'failed';
      if (text === 'redirect') return !!record.redirectUrl;
      if (text === 'third-party') return isThirdParty(record, context.pageUrl);
      return false;
    default: return false;
  }
}

/**
 * Does `record` pass the filter? `parts`: parseFilter's; `options`: { kinds (a Set of NETWORK_KINDS, empty: all),
 * errorsOnly, thirdPartyOnly, hideData (data: and blob: addresses), hideExtensions (extensions' own), pageUrl }.
 */
export function matchesFilter(record, parts, options = {}) {
  if (options.kinds && options.kinds.size && !options.kinds.has(kindOf(record))) return false;
  if (options.errorsOnly && !['failed', 'client', 'server'].includes(statusClass(record))) return false;
  if (options.thirdPartyOnly && !isThirdParty(record, options.pageUrl)) return false;
  if (options.hideData && /^(?:data|blob):/i.test(record.url)) return false;
  if (options.hideExtensions && (/^(?:chrome|moz)-extension:/i.test(record.url) || /^(?:chrome|moz)-extension:/i.test(record.initiator))) return false;
  return parts.every((part) => matchesPart(record, part, options) !== part.negate);
}

// ---------------------------------------------------------------------------------------------------------- sorting

const PRIORITIES = ['VeryLow', 'Low', 'Medium', 'High', 'VeryHigh'];
/** What the column `column` sorts `record` by: a number or a text (null: unknown, last). */
export function sortValue(record, column, now = Date.now()) {
  switch (column) {
    case 'name': return nameOf(record.url).name.toLowerCase();
    case 'status': return record.error ? -1 : record.status || null;
    case 'method': return record.method;
    case 'type': return kindOf(record);
    case 'initiator': return initiatorText(record).toLowerCase() || null;
    case 'protocol': return record.protocol || null;
    case 'remote': return record.ip || null;
    case 'size': return sizeOf(record);
    case 'time': return durationOf(record, now);
    case 'speed': return speedOf(record);
    case 'priority': { const index = PRIORITIES.findIndex((name) => name.toLowerCase() === record.priority.toLowerCase()); return index < 0 ? null : index; }
    case 'cookies': return cookieNames(record).length;
    case 'setCookies': return setCookieNames(record).length;
    case 'cache': return record.cache || (record.fromCache ? 'cache' : null);
    default: return record.startTime;
  }
}
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
function compareValues(first, second) {
  if (first === second) return 0;
  if (first === null || first === undefined) return 1;
  if (second === null || second === undefined) return -1;
  if (typeof first === 'number' && typeof second === 'number') return first - second;
  return collator.compare(String(first), String(second));
}
/**
 * `records` sorted by `keys` ([{ column, descending }], the first one first; none: by when they started), each tie by the
 * next key, then by start. Unknown values go last whichever way. A new array; the order of equal ones is kept.
 */
export function sortRecords(records, keys = [], now = Date.now()) {
  const order = [...keys, { column: 'start', descending: false }];
  const decorated = records.map((record, index) => ({ record, index, values: order.map((key) => sortValue(record, key.column, now)) }));
  decorated.sort((first, second) => {
    for (let i = 0; i < order.length; i++) {
      const a = first.values[i], b = second.values[i];
      if (a === b) continue;
      if (a === null || a === undefined || b === null || b === undefined) return compareValues(a, b);
      const result = compareValues(a, b);
      if (result) return order[i].descending ? -result : result;
    }
    return first.index - second.index;
  });
  return decorated.map((item) => item.record);
}
/**
 * The sort keys after a click on `column`'s header: alone (`add` false) it becomes the only key, ascending, or the other way
 * round when it was already the first; with Shift (`add`) it is added (at most 3), or turned round when already there.
 */
export function toggleSort(keys, column, add = false) {
  const existing = keys.find((key) => key.column === column);
  if (!add) return [{ column, descending: !!(existing && keys[0] === existing && !existing.descending) }];
  if (existing) return keys.map((key) => (key === existing ? { column, descending: !key.descending } : key));
  return [...keys, { column, descending: false }].slice(-3);
}

// -------------------------------------------------------------------------------------------------------- waterfall

/** The time span the waterfall shows: { start, end } from the first request's start to the last one's end (or `now`). */
export function waterfallRange(records, now = Date.now(), markers = []) {
  let start = Infinity, end = -Infinity;
  for (const record of records) {
    if (!Number.isFinite(record.startTime)) continue;
    start = Math.min(start, record.startTime);
    end = Math.max(end, record.endTime ?? (record.finished ? record.startTime : now));
  }
  for (const marker of markers) if (Number.isFinite(marker) && marker >= start) end = Math.max(end, marker);
  if (!Number.isFinite(start)) return { start: 0, end: 1 };
  return { start, end: Math.max(end, start + 1) };
}
/** Where `time` is in `range`, from 0 to 1. */
export const waterfallPosition = (time, range) => Math.min(1, Math.max(0, (time - range.start) / (range.end - range.start)));

/**
 * The phases of a request in milliseconds, in order: [{ phase, duration }]. With the detailed timing (the page's Resource
 * Timing, or a HAR file): blocked, dns, connect, ssl, send, wait, receive; else queueing (until it was sent), wait (until
 * its response began) and receive (until its end).
 */
export function timingPhases(record, now = Date.now()) {
  if (record.timing) {
    return ['blocked', 'dns', 'connect', 'ssl', 'send', 'wait', 'receive']
      .map((phase) => ({ phase, duration: Math.max(0, Number(record.timing[phase]) || 0) }))
      .filter((item) => item.duration > 0);
  }
  const end = record.endTime ?? (record.finished ? null : now);
  const phases = [];
  const sent = record.sendTime ?? record.startTime;
  const responded = record.responseTime ?? (end !== null && record.status ? end : null);
  phases.push({ phase: 'blocked', duration: Math.max(0, sent - record.startTime) });
  if (responded !== null) phases.push({ phase: 'wait', duration: Math.max(0, responded - sent) });
  else if (end !== null) phases.push({ phase: 'wait', duration: Math.max(0, end - sent) });
  if (responded !== null && end !== null) phases.push({ phase: 'receive', duration: Math.max(0, end - responded) });
  return phases.filter((item) => item.duration > 0);
}
/** The waterfall bar of `record` in `range`: [{ phase, from, to }], from 0 to 1 each (a request with no length: a sliver). */
export function waterfallSegments(record, range, now = Date.now()) {
  const start = waterfallPosition(record.startTime, range);
  const phases = timingPhases(record, now);
  if (!phases.length) return [{ phase: record.finished ? 'receive' : 'wait', from: start, to: Math.min(1, start + 0.002) }];
  const segments = [];
  let time = record.startTime;
  for (const { phase, duration } of phases) {
    const from = waterfallPosition(time, range);
    time += duration;
    segments.push({ phase, from, to: Math.max(from, waterfallPosition(time, range)) });
  }
  return segments;
}

/** HAR-like timings (blocked, dns, connect, ssl, send, wait, receive in ms) from a Resource Timing entry; null when it hides them (another site without Timing-Allow-Origin). */
export function timingFromResourceEntry(entry) {
  if (!entry || !(entry.responseStart > 0) || !(entry.requestStart > 0)) return null;
  const difference = (from, to) => (from > 0 && to > 0 ? Math.max(0, to - from) : 0);
  return {
    blocked: difference(entry.startTime, entry.domainLookupStart || entry.fetchStart),
    dns: difference(entry.domainLookupStart, entry.domainLookupEnd),
    connect: difference(entry.connectStart, entry.secureConnectionStart > 0 ? entry.secureConnectionStart : entry.connectEnd),
    ssl: entry.secureConnectionStart > 0 ? difference(entry.secureConnectionStart, entry.connectEnd) : 0,
    send: 0,
    wait: difference(entry.requestStart, entry.responseStart),
    receive: difference(entry.responseStart, entry.responseEnd),
  };
}

// --------------------------------------------------------------------------------------------------------- initiator

/** Who started the request, in a few words: its script's place (the page's hook) or the page or frame it came from. */
export function initiatorText(record) {
  if (record.stack) {
    const first = record.stack.split('\n').map((line) => line.trim()).find(Boolean) || '';
    const match = /\(?((?:https?|file|chrome-extension|moz-extension):\/\/[^\s)]+?)(?::(\d+))?(?::\d+)?\)?$/.exec(first);
    if (match) return `${nameOf(match[1]).name || match[1]}${match[2] ? ':' + match[2] : ''}`;
  }
  return record.documentUrl || record.initiator || '';
}

// ---------------------------------------------------------------------------------------------- copying as commands

const PSEUDO = /^:/;
const SKIPPED_IN_COMMANDS = new Set(['content-length', 'host', 'connection']);
const requestBodyText = (record) => (record.requestBody && record.requestBody.text) || '';
const headersFor = (record) => record.requestHeaders.filter((header) => !PSEUDO.test(header.name) && !SKIPPED_IN_COMMANDS.has(header.name.toLowerCase()));

/** `text` as one word for bash: in '…', or $'…' when it holds a ' or a control character. */
export function quoteBash(text) {
  const value = String(text);
  if (!/[\0-\x1F\x7F'!]/.test(value)) return `'${value}'`;
  return "$'" + value.replace(/[\\']/g, '\\$&').replace(/[\0-\x1F\x7F!]/g, (character) => {
    const named = { '\n': '\\n', '\r': '\\r', '\t': '\\t' }[character];
    return named || (character === '!' ? '\\x21' : '\\x' + character.charCodeAt(0).toString(16).padStart(2, '0'));
  }) + "'";
}
/** `text` as one word for Windows' cmd.exe: in ^"…^" with every special character escaped with ^. */
export function quoteCmd(text) {
  const value = String(text).replace(/\\/g, '\\\\').replace(/"/g, '\\"')
    .replace(/[^a-zA-Z0-9\s_\-:=+~'/.,?;()*`]/g, '^$&')
    .replace(/%(?=[a-zA-Z0-9_])/g, '%^')
    .replace(/\r?\n/g, '^\n\n');
  return `^"${value}^"`;
}
/** `text` as a PowerShell string: in '…', a ' doubled. */
export const quotePowerShell = (text) => `'${String(text).replace(/['‘’‚‛]/g, '$&$&')}'`;

/** The request as a curl command, for bash (`shell` 'bash') or Windows' cmd.exe ('cmd'). */
export function curlCommand(record, shell = 'bash') {
  const quote = shell === 'cmd' ? quoteCmd : quoteBash;
  const parts = ['curl ' + quote(record.url)];
  const body = requestBodyText(record);
  let compressed = false;
  if (!(record.method === 'GET' && !body) && !(record.method === 'POST' && body)) parts.push('-X ' + quote(record.method));
  for (const header of headersFor(record)) {
    if (header.name.toLowerCase() === 'accept-encoding') { compressed = true; continue; }
    if (header.name.toLowerCase() === 'cookie') parts.push('-b ' + quote(header.value));
    else parts.push('-H ' + quote(`${header.name}: ${header.value}`));
  }
  if (body) parts.push('--data-raw ' + quote(body));
  if (compressed) parts.push('--compressed');
  return parts.join(shell === 'cmd' ? ' ^\n  ' : ' \\\n  ');
}
/** The request as PowerShell's Invoke-WebRequest. */
export function powerShellCommand(record) {
  const lines = [`Invoke-WebRequest -UseBasicParsing -Uri ${quotePowerShell(record.url)}`];
  lines.push(`-Method ${quotePowerShell(record.method)}`);
  const headers = [];
  let userAgent = '', contentType = '';
  for (const header of headersFor(record)) {
    const name = header.name.toLowerCase();
    if (name === 'user-agent') userAgent = header.value;
    else if (name === 'content-type') contentType = header.value;
    else if (name !== 'accept-encoding') headers.push(`  ${quotePowerShell(header.name)} = ${quotePowerShell(header.value)}`);
  }
  if (userAgent) lines.push(`-UserAgent ${quotePowerShell(userAgent)}`);
  if (headers.length) lines.push(`-Headers @{\n${headers.join('\n')}\n}`);
  if (contentType) lines.push(`-ContentType ${quotePowerShell(contentType)}`);
  const body = requestBodyText(record);
  if (body) lines.push(`-Body ${quotePowerShell(body)}`);
  return lines.join(' `\n');
}
// Headers a page's fetch() can't set (the browser does).
const FORBIDDEN = /^(?:accept-charset|accept-encoding|access-control-request-headers|access-control-request-method|connection|content-length|cookie|cookie2|date|dnt|expect|host|keep-alive|origin|referer|te|trailer|transfer-encoding|upgrade|user-agent|via|sec-.*|proxy-.*)$/i;
/** The request as JavaScript: fetch() in a page (`where` 'browser': what a page can't set left out, its referrer as such) or in Node.js ('node': every header). */
export function fetchCode(record, where = 'browser') {
  const headers = {};
  for (const header of headersFor(record)) {
    if (where === 'browser' && FORBIDDEN.test(header.name)) continue;
    headers[header.name.toLowerCase()] = header.value;
  }
  const options = { headers };
  const referrer = headerValue(record.requestHeaders, 'referer');
  if (where === 'browser' && referrer) options.referrer = referrer;
  const body = requestBodyText(record);
  options.body = body || null;
  options.method = record.method;
  if (where === 'browser') { options.mode = 'cors'; options.credentials = 'include'; }
  return `fetch(${JSON.stringify(record.url)}, ${JSON.stringify(options, null, 2)});`;
}

// --------------------------------------------------------------------------------------------------------------- HAR

const harHeaders = (headers) => headers.map((header) => ({ name: header.name, value: header.value }));
const harTime = (milliseconds) => (Number.isFinite(milliseconds) ? Math.round(milliseconds * 1000) / 1000 : -1);
/**
 * A HAR 1.2 log of `records`: `page` ({ url, title, startTime, contentLoaded, loaded }) its page, `version` the creator's.
 * Response bodies go in when they were captured (binary ones as base64).
 */
export function harLog(records, { page = null, version = '' } = {}) {
  const pageId = 'page_1';
  const pages = page ? [{
    startedDateTime: new Date(page.startTime || (records[0] && records[0].startTime) || Date.now()).toISOString(),
    id: pageId, title: page.title || page.url || '',
    pageTimings: {
      onContentLoad: page.contentLoaded && page.startTime ? harTime(page.contentLoaded - page.startTime) : -1,
      onLoad: page.loaded && page.startTime ? harTime(page.loaded - page.startTime) : -1,
    },
  }] : [];
  const entries = records.map((record) => {
    const phases = Object.fromEntries(timingPhases(record).map((item) => [item.phase, item.duration]));
    const timings = { blocked: harTime(phases.blocked ?? 0), dns: harTime(phases.dns ?? -1), connect: harTime(phases.connect ?? -1), ssl: harTime(phases.ssl ?? -1),
      send: harTime(phases.send ?? 0), wait: harTime(phases.wait ?? 0), receive: harTime(phases.receive ?? 0) };
    const mimeType = mimeTypeOf(record) || 'x-unknown';
    const content = { size: record.resourceSize ?? (record.responseBody ? record.responseBody.text.length : 0), mimeType };
    if (record.responseBody) {
      content.text = record.responseBody.text;
      if (record.responseBody.encoding === 'base64') content.encoding = 'base64';
    }
    const requestType = headerValue(record.requestHeaders, 'content-type');
    const request = {
      method: record.method, url: record.url, httpVersion: record.protocol || '', headers: harHeaders(record.requestHeaders),
      queryString: queryParameters(record.url), cookies: parseCookies(headerValue(record.requestHeaders, 'cookie')).map(({ name, value }) => ({ name, value })),
      headersSize: -1, bodySize: requestBodyText(record).length,
    };
    if (record.requestBody) {
      request.postData = { mimeType: requestType || (record.requestBody.form ? 'application/x-www-form-urlencoded' : ''), text: record.requestBody.text };
      if (record.requestBody.form) request.postData.params = record.requestBody.form.map(([name, value]) => ({ name, value }));
    }
    const entry = {
      startedDateTime: new Date(record.startTime).toISOString(),
      time: harTime(durationOf(record) ?? 0),
      request,
      response: {
        status: record.status, statusText: record.statusText || reasonOf(record.status), httpVersion: record.protocol || '',
        headers: harHeaders(record.responseHeaders), cookies: responseCookies(record).map(({ name, value, path, domain, expires, httpOnly, secure, sameSite }) => ({
          name, value, ...(path ? { path } : {}), ...(domain ? { domain } : {}), ...(expires ? { expires } : {}), httpOnly, secure, ...(sameSite ? { sameSite } : {}),
        })),
        content, redirectURL: record.redirectUrl || '', headersSize: -1, bodySize: record.transferSize ?? -1,
        ...(record.error ? { _error: record.error } : {}),
      },
      cache: {},
      timings,
      _resourceType: kindOf(record),
      ...(record.ip ? { serverIPAddress: record.ip } : {}),
      ...(page ? { pageref: pageId } : {}),
      ...(record.priority ? { _priority: record.priority } : {}),
      ...(record.cache || record.fromCache ? { _fromCache: record.cache || 'disk' } : {}),
      ...(record.initiator || record.stack ? { _initiator: { type: record.stack ? 'script' : 'other', url: record.initiator || undefined, stack: record.stack || undefined } } : {}),
      ...(record.messages.length ? { _webSocketMessages: record.messages.map((message) => ({ type: message.direction, time: message.time / 1000, opcode: message.binary ? 2 : 1, data: message.data })) } : {}),
    };
    return entry;
  });
  return { log: { version: '1.2', creator: { name: 'Windowful tabs', version }, pages, entries } };
}
const KIND_TO_TYPE = { document: 'main_frame', fetch: 'xmlhttprequest', stylesheet: 'stylesheet', script: 'script', font: 'font', image: 'image', media: 'media', manifest: 'web_manifest', websocket: 'websocket', wasm: 'other', other: 'other' };
const DEVTOOLS_TYPES = { xhr: 'xmlhttprequest', fetch: 'xmlhttprequest', document: 'main_frame', preflight: 'other', texttrack: 'media', eventsource: 'xmlhttprequest', ping: 'ping' };
/** The requests in a HAR file (`har`: its text or its JSON), as records; throws an Error('not-har') when it isn't one. */
export function recordsFromHar(har) {
  let json = har;
  if (typeof har === 'string') { try { json = JSON.parse(har); } catch { throw new Error('not-har'); } }
  const entries = json && json.log && Array.isArray(json.log.entries) ? json.log.entries : null;
  if (!entries) throw new Error('not-har');
  return entries.filter((entry) => entry && entry.request && typeof entry.request.url === 'string').map((entry, index) => {
    const startTime = Date.parse(entry.startedDateTime) || 0;
    const type = String(entry._resourceType || '').toLowerCase();
    const record = createRecord({ requestId: 'har-' + index, url: entry.request.url, method: entry.request.method, type: KIND_TO_TYPE[type] || DEVTOOLS_TYPES[type] || type || 'other', timeStamp: startTime });
    const response = entry.response || {};
    const timings = entry.timings || {};
    const positive = (value) => (Number.isFinite(value) && value > 0 ? value : 0);
    record.timing = { blocked: positive(timings.blocked), dns: positive(timings.dns), connect: Math.max(0, positive(timings.connect) - positive(timings.ssl)), ssl: positive(timings.ssl), send: positive(timings.send), wait: positive(timings.wait), receive: positive(timings.receive) };
    const total = Number.isFinite(entry.time) && entry.time >= 0 ? entry.time : Object.values(record.timing).reduce((sum, value) => sum + value, 0);
    record.endTime = startTime + total;
    record.sendTime = startTime + record.timing.blocked + record.timing.dns + record.timing.connect + record.timing.ssl;
    record.responseTime = record.sendTime + record.timing.send + record.timing.wait;
    record.status = Number(response.status) || 0;
    record.statusText = String(response.statusText || '');
    record.protocol = String(response.httpVersion || entry.request.httpVersion || '').toLowerCase();
    record.ip = String(entry.serverIPAddress || '').replace(/^\[|\]$/g, '');
    record.requestHeaders = cleanHeaders(entry.request.headers);
    record.responseHeaders = cleanHeaders(response.headers);
    if (entry.request.postData) {
      const params = Array.isArray(entry.request.postData.params) ? entry.request.postData.params.map((param) => [String(param.name), String(param.value ?? '')]) : null;
      record.requestBody = { text: String(entry.request.postData.text ?? (params ? params.map(([name, value]) => `${encodeURIComponent(name)}=${encodeURIComponent(value)}`).join('&') : '')), form: params && params.length ? params : null };
    }
    const content = response.content || {};
    if (typeof content.text === 'string') record.responseBody = { text: content.text, encoding: content.encoding === 'base64' ? 'base64' : '', mimeType: String(content.mimeType || ''), truncated: false };
    record.mimeType = String(content.mimeType || '').split(';')[0].trim().toLowerCase();
    record.resourceSize = Number.isFinite(content.size) && content.size >= 0 ? content.size : null;
    record.transferSize = Number.isFinite(response._transferSize) && response._transferSize >= 0 ? response._transferSize : Number.isFinite(response.bodySize) && response.bodySize >= 0 ? response.bodySize + Math.max(0, response.headersSize || 0) : null;
    record.redirectUrl = String(response.redirectURL || '');
    record.error = String(response._error || '');
    record.priority = String(entry._priority || '');
    const fromCache = entry._fromCache;
    if (fromCache) record.cache = fromCache === 'memory' ? 'memory' : fromCache === 'disk' ? 'disk' : 'cache';
    const initiator = entry._initiator || {};
    record.initiator = String(initiator.url || '');
    if (typeof initiator.stack === 'string') record.stack = initiator.stack;
    if (Array.isArray(entry._webSocketMessages)) record.messages = entry._webSocketMessages.map((message) => ({ direction: message.type === 'send' ? 'send' : 'receive', time: Math.round((Number(message.time) || 0) * 1000), data: String(message.data ?? ''), binary: message.opcode === 2 }));
    record.imported = true;
    record.finished = true;
    return record;
  });
}

// --------------------------------------------------------------------------------------- headers and properties as text

/**
 * `pairs` ([{ name, value }]) as text to paste: 'lines' (Name: value), 'json' (an object; a name that comes again: an
 * array of its values) or 'table' (a Markdown table).
 */
export function pairsText(pairs, format = 'lines') {
  if (format === 'json') {
    const object = {};
    for (const { name, value } of pairs) {
      if (!Object.hasOwn(object, name)) object[name] = value;
      else object[name] = [].concat(object[name], value);
    }
    return JSON.stringify(object, null, 2);
  }
  if (format === 'table') {
    const cell = (text) => String(text).replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');
    return ['| Name | Value |', '| --- | --- |', ...pairs.map(({ name, value }) => `| ${cell(name)} | ${cell(value)} |`)].join('\n');
  }
  return pairs.map(({ name, value }) => `${name}: ${value}`).join('\n');
}
/**
 * Several requests' properties (`rows`: a [{ name, value }] list each, the same names in each) as text: 'lines' (a block
 * of Name: value lines each, a blank line between), 'json' (an array of objects) or 'table' (a Markdown table, a row each).
 */
export function recordsText(rows, format = 'lines') {
  if (format === 'json') return JSON.stringify(rows.map((pairs) => Object.fromEntries(pairs.map(({ name, value }) => [name, value]))), null, 2);
  if (format === 'table') {
    if (!rows.length) return '';
    const cell = (text) => String(text).replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');
    const names = rows[0].map((pair) => pair.name);
    return [`| ${names.map(cell).join(' | ')} |`, `| ${names.map(() => '---').join(' | ')} |`, ...rows.map((pairs) => `| ${pairs.map((pair) => cell(pair.value)).join(' | ')} |`)].join('\n');
  }
  return rows.map((pairs) => pairsText(pairs, 'lines')).join('\n\n');
}

// ---------------------------------------------------------------------------------------------- cookies and payloads

/** A Cookie header's cookies: [{ name, value }]. */
export function parseCookies(header) {
  return String(header || '').split(';').map((part) => part.trim()).filter(Boolean).map((part) => {
    const at = part.indexOf('=');
    return at < 0 ? { name: '', value: part } : { name: part.slice(0, at).trim(), value: part.slice(at + 1).trim() };
  });
}
/** A Set-Cookie line as { name, value, domain, path, expires, maxAge, secure, httpOnly, sameSite, partitioned, priority }. */
export function parseSetCookie(line) {
  const [pair, ...attributes] = String(line || '').split(';');
  const at = pair.indexOf('=');
  const cookie = { name: at < 0 ? '' : pair.slice(0, at).trim(), value: at < 0 ? pair.trim() : pair.slice(at + 1).trim(), domain: '', path: '', expires: '', maxAge: '', secure: false, httpOnly: false, sameSite: '', partitioned: false, priority: '' };
  for (const attribute of attributes) {
    const equals = attribute.indexOf('=');
    const name = (equals < 0 ? attribute : attribute.slice(0, equals)).trim().toLowerCase();
    const value = equals < 0 ? '' : attribute.slice(equals + 1).trim();
    if (name === 'domain') cookie.domain = value;
    else if (name === 'path') cookie.path = value;
    else if (name === 'expires') cookie.expires = value;
    else if (name === 'max-age') cookie.maxAge = value;
    else if (name === 'secure') cookie.secure = true;
    else if (name === 'httponly') cookie.httpOnly = true;
    else if (name === 'samesite') cookie.sameSite = value;
    else if (name === 'partitioned') cookie.partitioned = true;
    else if (name === 'priority') cookie.priority = value;
  }
  return cookie;
}
/** The cookies the response set (each Set-Cookie header; Firefox puts several in one, a line each). */
export function responseCookies(record) {
  return record.responseHeaders.filter((header) => header.name.toLowerCase() === 'set-cookie')
    .flatMap((header) => header.value.split('\n')).filter((line) => line.trim()).map(parseSetCookie);
}
/** The query string's parameters: [{ name, value }]. */
export function queryParameters(url) {
  try { return [...new URL(url).searchParams].map(([name, value]) => ({ name, value })); } catch { return []; }
}
/**
 * What the request sent, to show: { kind: 'form' (params), 'json' (json), 'text' (text) } or null. A form is the
 * browser's own parsing, or an urlencoded body; JSON is parsed when it can be.
 */
export function payloadOf(record) {
  const body = record.requestBody;
  if (!body) return null;
  if (body.form) return { kind: 'form', params: body.form.map(([name, value]) => ({ name, value })), text: body.text };
  const text = body.text || '';
  const type = headerValue(record.requestHeaders, 'content-type').toLowerCase();
  if (/json/.test(type) || /^\s*[[{]/.test(text)) { try { return { kind: 'json', json: JSON.parse(text), text }; } catch {} }
  if (/x-www-form-urlencoded/.test(type)) return { kind: 'form', params: [...new URLSearchParams(text)].map(([name, value]) => ({ name, value })), text };
  return { kind: 'text', text };
}

// --------------------------------------------------------------------------------------------------------------- errors

/** The net::ERR_ kinds the inspector explains in plain words (networkErrorExplained); anything else is 'other'. */
export const ERROR_KINDS = Object.freeze(['nameNotResolved', 'disconnected', 'refused', 'reset', 'closed', 'timedOut', 'aborted', 'blockedByClient',
  'blockedByResponse', 'blockedByOrb', 'certificate', 'tooManyRedirects', 'emptyResponse', 'accessDenied', 'unreachable', 'networkChanged',
  'unsafePort', 'protocol', 'decoding', 'invalidResponse', 'fileNotFound', 'cacheMiss', 'failed']);
const ERROR_PATTERNS = [
  ['nameNotResolved', /NAME_NOT_RESOLVED|NAME_RESOLUTION_FAILED|UNKNOWN_HOST|DNS_/],
  ['disconnected', /INTERNET_DISCONNECTED|NS_ERROR_OFFLINE/],
  ['refused', /CONNECTION_REFUSED/],
  ['reset', /CONNECTION_RESET|NET_RESET/],
  ['closed', /CONNECTION_CLOSED|NET_INTERRUPT|NET_PARTIAL_TRANSFER/],
  ['timedOut', /TIMED_OUT|NET_TIMEOUT/],
  ['aborted', /ABORTED|BINDING_ABORTED|NS_ERROR_ABORT/],
  ['blockedByClient', /BLOCKED_BY_CLIENT|BLOCKED_BY_ADMINISTRATOR|CONTENT_BLOCKED|NS_ERROR_BLOCKED/],
  ['blockedByOrb', /BLOCKED_BY_ORB|BLOCKED_BY_CORB/],
  ['blockedByResponse', /BLOCKED_BY_RESPONSE|BLOCKED_BY_CSP|CSP_BLOCKED/],
  ['certificate', /CERT_|SSL_|SEC_ERROR|SSL_ERROR|BAD_SSL|TLS/],
  ['tooManyRedirects', /TOO_MANY_REDIRECTS|REDIRECT_LOOP/],
  ['emptyResponse', /EMPTY_RESPONSE/],
  ['accessDenied', /ACCESS_DENIED|NS_ERROR_DOM_BAD_URI/],
  ['unreachable', /ADDRESS_UNREACHABLE|ADDRESS_INVALID|NETWORK_ACCESS_DENIED/],
  ['networkChanged', /NETWORK_CHANGED/],
  ['unsafePort', /UNSAFE_PORT|PORT_ACCESS_NOT_ALLOWED/],
  ['protocol', /HTTP2_|QUIC_|PROTOCOL_ERROR|NET_INADEQUATE_SECURITY/],
  ['decoding', /CONTENT_DECODING|INVALID_CONTENT_ENCODING|CORRUPTED_CONTENT/],
  ['invalidResponse', /INVALID_RESPONSE|INVALID_HTTP_RESPONSE|RESPONSE_HEADERS/],
  ['fileNotFound', /FILE_NOT_FOUND|NS_ERROR_FILE_NOT_FOUND/],
  ['cacheMiss', /CACHE_MISS|DOCUMENT_NOT_CACHED/],
  ['failed', /ERR_FAILED|NS_ERROR_FAILURE/],
];
/** What kind of error `error` (net::ERR_NAME_NOT_RESOLVED, NS_ERROR_UNKNOWN_HOST…) is: one of ERROR_KINDS, or 'other'. */
export function errorKind(error) {
  const code = String(error || '').toUpperCase();
  if (!code) return '';
  const found = ERROR_PATTERNS.find(([, pattern]) => pattern.test(code));
  return found ? found[0] : 'other';
}

// ------------------------------------------------------------------------------------------- the response's viewers

/** How to show a response: 'json', 'javascript', 'css', 'html', 'xml', 'image', 'font', 'media', 'text' or 'binary'. */
export function viewOf(mimeType, url = '') {
  const type = String(mimeType || '').toLowerCase();
  if (/json|\+json$/.test(type)) return 'json';
  if (/javascript|ecmascript/.test(type)) return 'javascript';
  if (type === 'text/css') return 'css';
  if (type === 'text/html' || type === 'application/xhtml+xml') return 'html';
  if (type === 'image/svg+xml') return 'image';
  if (/xml/.test(type)) return 'xml';
  if (type.startsWith('image/')) return 'image';
  if (type.startsWith('font/') || /font-woff|font-sfnt|vnd\.ms-fontobject/.test(type)) return 'font';
  if (/^(?:audio|video)\//.test(type)) return 'media';
  if (type.startsWith('text/') || /x-www-form-urlencoded|graphql/.test(type)) return 'text';
  if (!type) {
    const extension = (/\.(\w+)(?:$|[?#])/.exec(url) || [])[1];
    return { json: 'json', js: 'javascript', mjs: 'javascript', css: 'css', html: 'html', htm: 'html', svg: 'image', png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', avif: 'image', ico: 'image', woff: 'font', woff2: 'font', ttf: 'font', otf: 'font', xml: 'xml', txt: 'text', mp4: 'media', webm: 'media', mp3: 'media' }[String(extension).toLowerCase()] || 'text';
  }
  return 'binary';
}

/** `text` laid out to read: JSON indented; CSS a rule and a declaration a line. Anything else (or what doesn't parse) as it is. */
export function prettyText(text, view) {
  if (view === 'json') { try { return JSON.stringify(JSON.parse(text), null, 2); } catch { return text; } }
  if (view === 'css' && !/\n\s/.test(text.slice(0, 2000))) {
    let depth = 0;
    return text.replace(/\s*([{};])\s*/g, (match, character) => {
      if (character === '{') { depth++; return ' {\n' + '  '.repeat(depth); }
      if (character === '}') { depth = Math.max(0, depth - 1); return '\n' + '  '.repeat(depth) + '}\n' + '  '.repeat(depth); }
      return ';\n' + '  '.repeat(depth);
    }).replace(/\n\s*\n/g, '\n').trim();
  }
  return text;
}

const TOKENS = {
  json: [['string', /"(?:\\.|[^"\\])*"(?=\s*:)/y, 'property'], ['string', /"(?:\\.|[^"\\])*"/y], ['number', /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/y], ['keyword', /\b(?:true|false|null)\b/y], ['punctuation', /[{}[\],:]/y]],
  javascript: [['comment', /\/\/[^\n]*|\/\*[\s\S]*?\*\//y], ['string', /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`/y], ['number', /\b\d+(?:\.\d+)?\b/y],
    ['keyword', /\b(?:const|let|var|function|return|if|else|for|while|do|switch|case|break|continue|new|this|class|extends|import|export|from|default|async|await|try|catch|finally|throw|typeof|instanceof|in|of|null|undefined|true|false|yield|delete|void)\b/y], ['punctuation', /[{}()[\];,.]/y]],
  css: [['comment', /\/\*[\s\S]*?\*\//y], ['string', /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/y], ['property', /[\w-]+(?=\s*:)/y], ['number', /#[\da-fA-F]{3,8}\b|-?\d+(?:\.\d+)?(?:px|em|rem|%|s|ms|vh|vw|deg|fr)?/y], ['keyword', /@[\w-]+|!important/y], ['punctuation', /[{}();:,]/y]],
  html: [['comment', /<!--[\s\S]*?-->/y], ['tag', /<\/?[\w:-]+|\/?>/y], ['attribute', /[\w:-]+(?==)/y], ['string', /"[^"]*"|'[^']*'/y]],
};
TOKENS.xml = TOKENS.html;
/**
 * `text` in coloured pieces for the response viewer: [{ text, kind }] (kind: string, number, keyword, comment, punctuation,
 * property, tag, attribute; '' for the rest). Simple and fast, not a full parser: past `limit` characters, the rest is plain.
 */
export function highlight(text, view, limit = 200000) {
  const rules = TOKENS[view];
  if (!rules) return [{ text, kind: '' }];
  const pieces = [];
  let plain = '', i = 0;
  const end = Math.min(text.length, limit);
  const flush = () => { if (plain) { pieces.push({ text: plain, kind: '' }); plain = ''; } };
  outer: while (i < end) {
    for (const [kind, pattern, alias] of rules) {
      pattern.lastIndex = i;
      const match = pattern.exec(text);
      if (match && match[0]) {
        flush();
        pieces.push({ text: match[0], kind: alias || kind });
        i += match[0].length;
        continue outer;
      }
    }
    plain += text[i++];
  }
  flush();
  if (end < text.length) pieces.push({ text: text.slice(end), kind: '' });
  return pieces;
}

/** A JSON value's place as JavaScript reads it: ['a', 0, 'b c'] -> $.a[0]["b c"]. */
export function jsonPath(path) {
  return '$' + path.map((part) => (typeof part === 'number' ? `[${part}]` : /^[A-Za-z_$][\w$]*$/.test(part) ? `.${part}` : `[${JSON.stringify(part)}]`)).join('');
}
/** A Server-Timing header's metrics: [{ name, duration (ms, or null), description }]. */
export function parseServerTiming(header) {
  return String(header || '').split(',').map((part) => part.trim()).filter(Boolean).map((part) => {
    const [name, ...parameters] = part.split(';').map((piece) => piece.trim());
    const metric = { name, duration: null, description: '' };
    for (const parameter of parameters) {
      const equals = parameter.indexOf('=');
      if (equals < 0) continue;
      const key = parameter.slice(0, equals).trim().toLowerCase();
      const value = parameter.slice(equals + 1).trim().replace(/^"(.*)"$/, '$1');
      if (key === 'dur' && Number.isFinite(Number(value))) metric.duration = Number(value);
      else if (key === 'desc') metric.description = value;
    }
    return metric;
  });
}

// ------------------------------------------------------------------------------------------------- the page's own hook

/**
 * Runs in the inspected page's own world (chrome.scripting.executeScript, world MAIN): wraps fetch, XMLHttpRequest and
 * WebSocket so the inspector can show what they sent and received (webRequest never sees bodies). It keeps at most a few
 * hundred entries, each body cut at `limit` characters, until the inspector takes them (networkHookTake). Self-contained:
 * nothing from this module is in scope there. Idempotent: a second run only turns it on again.
 */
export function networkHook(limit) {
  const KEY = Symbol.for('tabazing.network');
  if (window[KEY]) { window[KEY].on = true; return true; }
  const entries = [];
  const hook = { on: true, take: () => entries.splice(0) };
  Object.defineProperty(window, KEY, { value: hook, configurable: true });
  const push = (entry) => { if (!hook.on) return; entries.push(entry); if (entries.length > 400) entries.shift(); };
  const stack = () => String(new Error().stack || '').split('\n').slice(3).map((line) => line.trim().replace(/^at\s+/, '')).filter((line) => line && !line.startsWith('Error')).slice(0, 25).join('\n');
  const absolute = (url) => { try { return new URL(String(url), location.href).href; } catch { return String(url); } };
  const textual = (type) => !type || /^text\/|json|javascript|xml|x-www-form-urlencoded|graphql|svg/.test(type);
  const base64 = (buffer) => { let text = ''; const bytes = new Uint8Array(buffer); for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(text); };
  const bodyText = (body) => {
    if (body === undefined || body === null) return '';
    if (typeof body === 'string') return body.slice(0, limit);
    if (body instanceof URLSearchParams) return body.toString().slice(0, limit);
    if (typeof FormData !== 'undefined' && body instanceof FormData) return [...body].map(([name, value]) => `${encodeURIComponent(name)}=${typeof value === 'string' ? encodeURIComponent(value) : `[${value.name || 'file'}]`}`).join('&').slice(0, limit);
    if (body instanceof Blob) return `[${body.size} bytes]`;
    if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) return `[${body.byteLength} bytes]`;
    return '';
  };
  const readResponse = async (response) => {
    const type = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (type === 'text/event-stream' || !response.body) return { body: '', encoding: '', truncated: false, mimeType: type };
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0, truncated = false;
    const cap = textual(type) ? limit * 4 : limit;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.byteLength;
      if (size > cap) { truncated = true; reader.cancel().catch(() => {}); break; }
    }
    const all = new Uint8Array(size);
    let at = 0;
    for (const chunk of chunks) { all.set(chunk, at); at += chunk.byteLength; }
    if (textual(type)) { const text = new TextDecoder().decode(all); return { body: text.slice(0, limit), encoding: '', truncated: truncated || text.length > limit, mimeType: type }; }
    return { body: base64(all.subarray(0, limit)), encoding: 'base64', truncated: truncated || size > limit, mimeType: type };
  };
  const originalFetch = window.fetch;
  if (typeof originalFetch === 'function') {
    window.fetch = function fetch(input, init) {
      const request = input instanceof Request ? input : null;
      const entry = { kind: 'fetch', url: absolute(request ? request.url : input), method: String((init && init.method) || (request && request.method) || 'GET').toUpperCase(), time: Date.now(), stack: stack(), requestBody: bodyText(init && init.body) };
      const promise = originalFetch.apply(this, arguments);
      if (hook.on) {
        promise.then((response) => readResponse(response.clone()).then((read) => push({ ...entry, status: response.status, ...read }))).catch(() => push({ ...entry, status: 0, body: '', encoding: '', truncated: false, mimeType: '' }));
      }
      return promise;
    };
  }
  const xhr = XMLHttpRequest.prototype;
  const originalOpen = xhr.open, originalSend = xhr.send;
  const details = new WeakMap();
  xhr.open = function open(method, url) { details.set(this, { method: String(method || 'GET').toUpperCase(), url: absolute(url) }); return originalOpen.apply(this, arguments); };
  xhr.send = function send(body) {
    const known = details.get(this);
    if (known && hook.on) {
      const entry = { kind: 'xhr', url: known.url, method: known.method, time: Date.now(), stack: stack(), requestBody: bodyText(body) };
      this.addEventListener('loadend', () => {
        const mimeType = (this.getResponseHeader('content-type') || '').split(';')[0].trim().toLowerCase();
        let text = '', encoding = '';
        try {
          if (this.responseType === '' || this.responseType === 'text') text = this.responseText;
          else if (this.responseType === 'json') text = JSON.stringify(this.response);
          else if (this.responseType === 'arraybuffer' && this.response) { text = base64(this.response.slice(0, limit)); encoding = 'base64'; }
          else if (this.responseType === 'document' && this.response) text = new XMLSerializer().serializeToString(this.response);
        } catch {}
        push({ ...entry, status: this.status, body: String(text).slice(0, limit), encoding, truncated: String(text).length > limit, mimeType });
      }, { once: true });
    }
    return originalSend.apply(this, arguments);
  };
  const OriginalSocket = window.WebSocket;
  if (typeof OriginalSocket === 'function') {
    const frame = (socket, direction, data) => {
      const binary = typeof data !== 'string';
      const size = binary ? (data && (data.byteLength ?? data.size)) || 0 : data.length;
      push({ kind: 'frame', url: socket.url, direction, time: Date.now(), binary, size, data: binary ? '' : data.slice(0, limit) });
    };
    window.WebSocket = new Proxy(OriginalSocket, {
      construct(target, parameters, newTarget) {
        const socket = Reflect.construct(target, parameters, newTarget);
        push({ kind: 'socket', url: socket.url, time: Date.now(), stack: stack() });
        socket.addEventListener('message', (event) => frame(socket, 'receive', event.data));
        socket.addEventListener('close', (event) => push({ kind: 'frame', url: socket.url, direction: 'close', time: Date.now(), binary: false, size: 0, data: `${event.code} ${event.reason || ''}`.trim() }));
        const send = socket.send;
        socket.send = function sendFrame(data) { frame(socket, 'send', data); return send.call(this, data); };
        return socket;
      },
    });
  }
  return true;
}
/** Runs in the page's world too: what the hook gathered since last asked (and nothing more is kept). `stop`: turn it off. */
export function networkHookTake(stop) {
  const hook = window[Symbol.for('tabazing.network')];
  if (!hook) return [];
  if (stop) hook.on = false;
  return hook.take();
}

/**
 * The record the hook's `entry` belongs to among `records`: the same address and method, started at about the same time
 * (closest first), not given a body yet; or null.
 */
export function recordForHookEntry(records, entry) {
  let best = null, bestDistance = Infinity;
  for (const record of records) {
    if (record.url !== entry.url || record.method !== entry.method || record.responseBody) continue;
    const distance = Math.abs(record.startTime - entry.time);
    if (distance < 5000 && distance < bestDistance) { best = record; bestDistance = distance; }
  }
  return best;
}

/**
 * Runs in the inspected page (chrome.scripting.executeScript): its Resource Timing entries that ended after `since` (a
 * wall-clock time), its navigation's (with when DOMContentLoaded and load ended) and its time origin. Self-contained.
 */
export function pageTimings(since) {
  const origin = performance.timeOrigin || Date.now() - performance.now();
  const fields = ['name', 'startTime', 'fetchStart', 'domainLookupStart', 'domainLookupEnd', 'connectStart', 'secureConnectionStart', 'connectEnd', 'requestStart', 'responseStart', 'responseEnd', 'transferSize', 'encodedBodySize', 'decodedBodySize', 'nextHopProtocol'];
  const pick = (entry) => Object.fromEntries(fields.map((field) => [field, entry[field]]));
  const resources = performance.getEntriesByType('resource').filter((entry) => origin + entry.responseEnd >= since).slice(-500).map(pick);
  const navigation = performance.getEntriesByType('navigation')[0];
  return {
    origin, url: location.href, top: window === window.top, resources,
    navigation: navigation ? { ...pick(navigation), contentLoaded: navigation.domContentLoadedEventEnd, loaded: navigation.loadEventEnd } : null,
  };
}
/** The record a Resource Timing `entry` (pageTimings', its page's time `origin`) belongs to: the same address, started within a second of it, closest first; or null. */
export function recordForTiming(records, entry, origin) {
  const start = origin + entry.startTime;
  let best = null, bestDistance = Infinity;
  for (const record of records) {
    if (record.url !== entry.name || record.timed) continue;
    const distance = Math.abs(record.startTime - start);
    if (distance < 1500 && distance < bestDistance) { best = record; bestDistance = distance; }
  }
  return best;
}
/** What a Resource Timing `entry` tells of `record`: its phases, its protocol (h2, h3), its sizes; a body fetched from the cache. */
export function applyTiming(record, entry) {
  record.timed = true;
  const timing = timingFromResourceEntry(entry);
  if (timing) record.timing = timing;
  if (entry.nextHopProtocol) record.protocol = entry.nextHopProtocol;
  if (entry.decodedBodySize > 0) record.resourceSize = entry.decodedBodySize;
  if (entry.transferSize > 0) record.transferSize = entry.transferSize;
  else if (entry.transferSize === 0 && entry.decodedBodySize > 0) { record.transferSize = 0; if (!record.cache) record.cache = 'cache'; }
  return record;
}

// ---------------------------------------------------------------------------------------------- fetching and replaying

/** A response's `bytes` (Uint8Array) as a record's responseBody: text when its `mimeType` is textual, else Base64. */
export function responseBodyOf(bytes, mimeType = '', truncated = false) {
  const type = String(mimeType || '').split(';')[0].trim().toLowerCase();
  if (!type || /^text\/|json|javascript|ecmascript|xml|x-www-form-urlencoded|graphql|svg/.test(type)) {
    return { text: new TextDecoder().decode(bytes), encoding: '', mimeType: type, truncated };
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return { text: btoa(binary), encoding: 'base64', mimeType: type, truncated };
}

// Headers the page's fetch can't send again (the browser sets them, or refuses them) or that HTTP/2 shows as pseudo-headers.
const NOT_REPLAYED = /^(?::|host$|content-length$|connection$|keep-alive$|cookie$|cookie2$|origin$|referer$|user-agent$|accept-encoding$|accept-charset$|date$|dnt$|expect$|te$|trailer$|transfer-encoding$|upgrade$|via$|sec-|proxy-|access-control-request-)/i;
/**
 * What replaying `record` sends (replayRequest's argument): { url, method, headers ([name, value]), body (text), form
 * ([name, value] for a multipart form, which the page builds again with its own boundary) }.
 */
export function replayOf(record) {
  const body = record.requestBody;
  const multipart = !!(body && body.form) && /multipart\/form-data/i.test(headerValue(record.requestHeaders, 'content-type'));
  const headers = record.requestHeaders
    .filter((header) => !NOT_REPLAYED.test(header.name) && !(multipart && header.name.toLowerCase() === 'content-type'))
    .map((header) => [header.name, header.value]);
  const sends = !!body && !/^(?:GET|HEAD)$/.test(record.method);
  return { url: record.url, method: record.method, headers, body: sends && !multipart ? body.text || '' : null, form: sends && multipart ? body.form : null };
}
/** Runs in the inspected page's world: send `request` (replayOf's) again with its cookies. Resolves to its status, or the error's text. Self-contained. */
export function replayRequest(request) {
  const init = { method: request.method, headers: request.headers, credentials: 'include' };
  if (request.form) {
    const data = new FormData();
    for (const [name, value] of request.form) data.append(name, value);
    init.body = data;
  } else if (request.body !== null) init.body = request.body;
  return fetch(request.url, init).then((response) => ({ status: response.status }), (error) => ({ error: String((error && error.message) || error) }));
}
