// Turbo mode's arithmetic (utils/turbo-engine.js runs it): what a server's answer to the first byte says about the file (its
// size, whether it serves byte ranges, what tells this copy of it from a changed one, its name), the file cut into parts
// read side by side, a connection that has finished taking half of the part with the most left (work stealing), how many
// connections to use (more while the speed keeps growing with them), and how long to wait before trying again (doubling,
// with some randomness so that many downloads don't all knock at once). Pure: no fetch, no files, no chrome.*.

export const TURBO_MIN_SEGMENT = 1024 * 1024; // the smallest part worth a connection of its own
export const TURBO_START_CONNECTIONS = 4;
export const TURBO_GROWTH = 1.1; // more connections are kept while the speed grows by a tenth with each step

/** The file's name in a Content-Disposition header ('' when it gives none). */
export function dispositionName(header) {
  const text = String(header || '');
  const extended = /filename\*\s*=\s*([^']*)'[^']*'([^;]+)/i.exec(text);
  if (extended) {
    try { return decodeURIComponent(extended[2].trim().replace(/^"|"$/g, '')); } catch {}
  }
  const plain = /filename\s*=\s*("([^"]*)"|[^;]+)/i.exec(text);
  return plain ? (plain[2] !== undefined ? plain[2] : plain[1]).trim() : '';
}

/**
 * What the answer to `Range: bytes=0-0` says: { size (0: unknown), ranges (it serves parts), etag (a strong one only: a weak
 * one can't ask If-Range), lastModified, name, mime }. `headers`: anything with get(name).
 */
export function readProbe(status, headers) {
  const get = (name) => (headers && typeof headers.get === 'function' ? headers.get(name) || '' : '');
  const range = /^bytes\s+\d+-\d+\/(\d+)$/i.exec(get('content-range').trim());
  const length = Number(get('content-length'));
  const size = status === 206 && range ? Number(range[1]) : status === 200 && length > 0 ? length : 0;
  const ranges = status === 206 ? !!range : status === 200 && /\bbytes\b/i.test(get('accept-ranges'));
  const etag = get('etag').trim();
  return {
    size, ranges: ranges && size > 0, etag: /^"[^"]*"$/.test(etag) ? etag : '', lastModified: get('last-modified').trim(),
    name: dispositionName(get('content-disposition')), mime: get('content-type').split(';')[0].trim().toLowerCase(),
  };
}

/** Whether a saved job's file is still the one the server has: the same size, and the same ETag / date where both are known. */
export function sameFile(saved, probe) {
  if (!saved || !probe || saved.size !== probe.size) return false;
  if (saved.etag && probe.etag && saved.etag !== probe.etag) return false;
  if (saved.lastModified && probe.lastModified && saved.lastModified !== probe.lastModified) return false;
  return true;
}

/** `size` bytes cut into `count` parts (fewer when they would be smaller than `minimum`): [{ start, end (not included), position }]. */
export function planSegments(size, count, minimum = TURBO_MIN_SEGMENT) {
  if (!(size > 0)) return [];
  const parts = Math.max(1, Math.min(Math.floor(count) || 1, Math.floor(size / Math.max(1, minimum)) || 1));
  const each = Math.ceil(size / parts);
  const segments = [];
  for (let start = 0; start < size; start += each) segments.push({ start, end: Math.min(size, start + each), position: start });
  return segments;
}

/** The bytes a part has yet to read. */
export const bytesLeft = (segment) => Math.max(0, segment.end - segment.position);
/** The bytes read of all the parts. */
export const bytesDone = (segments) => segments.reduce((total, segment) => total + Math.max(0, segment.position - segment.start), 0);
/** Whether every part is read. */
export const allDone = (segments) => segments.length > 0 && segments.every((segment) => bytesLeft(segment) === 0);

/**
 * Work stealing: the busy part with the most left (`busy`: a Set of them) gives the second half of what it has left to a new
 * part, for a connection that has none: { donor, segment } (the donor's end moved back), or null when none has at least two
 * `minimum`s left.
 */
export function stealSegment(segments, busy, minimum = TURBO_MIN_SEGMENT) {
  let donor = null;
  for (const segment of segments) if (busy.has(segment) && bytesLeft(segment) >= 2 * minimum && (!donor || bytesLeft(segment) > bytesLeft(donor))) donor = segment;
  if (!donor) return null;
  const middle = donor.position + Math.ceil(bytesLeft(donor) / 2);
  const segment = { start: middle, end: donor.end, position: middle };
  donor.end = middle;
  segments.push(segment);
  segments.sort((first, second) => first.start - second.start);
  return { donor, segment };
}

/**
 * The parts saved for a file of `size` bytes, checked: sorted, inside the file, not overlapping, together covering all of it
 * (each part's start to its end). null when they don't (the file is cut again from the start).
 */
export function cleanSegments(raw, size) {
  if (!Array.isArray(raw) || !raw.length || !(size > 0)) return null;
  const segments = raw.map((segment) => ({ start: Number(segment && segment.start), end: Number(segment && segment.end), position: Number(segment && segment.position) }))
    .sort((first, second) => first.start - second.start);
  let expected = 0;
  for (const segment of segments) {
    if (![segment.start, segment.end, segment.position].every(Number.isInteger) || segment.start !== expected || segment.end <= segment.start
      || segment.position < segment.start || segment.position > segment.end) return null;
    expected = segment.end;
  }
  return expected === size ? segments : null;
}

/**
 * How many connections next: while the speed measured with the last step is a tenth better than before it (`previousSpeed`),
 * more (half as many again, at least one), up to `max`; else the count stays and is settled. { count, settled }.
 */
export function nextConnectionCount({ current, max, speed, previousSpeed }) {
  if (current >= max) return { count: max, settled: true };
  if (previousSpeed > 0 && !(speed >= previousSpeed * TURBO_GROWTH)) return { count: current, settled: true };
  return { count: Math.min(max, current + Math.max(1, Math.ceil(current / 2))), settled: false };
}

/**
 * How long to wait before try number `attempt` (1, 2…): `base` doubled each time, at most `max`, made up to `jitter` of it
 * shorter or longer at random (so that many downloads that broke together don't all come back together).
 */
export function backoffDelay(attempt, { base = 1000, max = 5 * 60 * 1000, jitter = 0.25, random = Math.random } = {}) {
  const plain = Math.min(max, base * 2 ** Math.max(0, Math.floor(attempt) - 1));
  return Math.max(0, Math.round(plain * (1 + jitter * (random() * 2 - 1))));
}
