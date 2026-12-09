// Zip files, made and read back (stored or deflated entries): the backup's tabazing-backup-<date>.zip (utils/backup.js),
// the Firefox package (scripts/firefox.js) and the media downloader's "One ZIP file" (zipBlobs: download.js). Nothing here
// touches the extension's APIs, so Node can run it too.
const MAX_ENTRY = 50 * 1024 * 1024; // an entry bigger than this isn't one of ours (unzipFiles skips it)
const CRC = (() => { const table = new Uint32Array(256); for (let byte = 0; byte < 256; byte++) { let crc = byte; for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1; table[byte] = crc >>> 0; } return table; })();
const crcOf = (bytes, crc) => {
  for (let i = 0; i < bytes.length; i++) crc = CRC[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return crc;
};
export function crc32(bytes) {
  return (crcOf(bytes, 0xffffffff) ^ 0xffffffff) >>> 0;
}
/** A zip of these files ([{ name, data }]: data a string or bytes), stored (not compressed: JSON is small). */
export function zipFiles(files, when = new Date()) {
  const encoder = new TextEncoder();
  const dosTime = (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1);
  const dosDate = ((when.getFullYear() - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate();
  const parts = [], central = [];
  let offset = 0;
  for (const file of files) {
    const name = encoder.encode(file.name);
    const data = typeof file.data === 'string' ? encoder.encode(file.data) : file.data;
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true); // UTF-8 names
    local.setUint16(8, 0, true); local.setUint16(10, dosTime, true); local.setUint16(12, dosDate, true);
    local.setUint32(14, crc, true); local.setUint32(18, data.length, true); local.setUint32(22, data.length, true);
    local.setUint16(26, name.length, true); local.setUint16(28, 0, true);
    parts.push(new Uint8Array(local.buffer), name, data);
    const centralHeader = new DataView(new ArrayBuffer(46));
    centralHeader.setUint32(0, 0x02014b50, true); centralHeader.setUint16(4, 20, true); centralHeader.setUint16(6, 20, true); centralHeader.setUint16(8, 0x0800, true);
    centralHeader.setUint16(10, 0, true); centralHeader.setUint16(12, dosTime, true); centralHeader.setUint16(14, dosDate, true);
    centralHeader.setUint32(16, crc, true); centralHeader.setUint32(20, data.length, true); centralHeader.setUint32(24, data.length, true);
    centralHeader.setUint16(28, name.length, true); centralHeader.setUint32(42, offset, true);
    central.push(new Uint8Array(centralHeader.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const size = central.reduce((total, part) => total + part.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, size, true); end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((total, part) => total + part.length, 0));
  let at = 0;
  for (const part of all) { out.set(part, at); at += part.length; }
  return out;
}
async function inflateRaw(bytes) {
  const stream = new Response(bytes).body.pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const LIMIT = 0xffffffff;
/** The names made unique within an archive or a folder: "a.mp4", "a (2).mp4"... (letter case ignored) */
export function uniqueNames(names) {
  const taken = new Set();
  return names.map((name) => {
    const dot = name.lastIndexOf('.');
    const [base, extension] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
    let candidate = name;
    for (let count = 2; taken.has(candidate.toLowerCase()); count++) candidate = `${base} (${count})${extension}`;
    taken.add(candidate.toLowerCase());
    return candidate;
  });
}

/**
 * A zip of large files ([{ name, data: Blob }]) as a Blob: stored (media doesn't get smaller), with ZIP64 records where a
 * file or the whole is 4 GB or more, the files read a piece at a time (never whole in memory). `onProgress(0…1)`.
 */
export async function zipBlobs(files, { onProgress = () => {}, when = new Date() } = {}) {
  const encoder = new TextEncoder();
  const dosTime = (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1);
  const dosDate = ((when.getFullYear() - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate();
  const names = uniqueNames(files.map((file) => file.name));
  const total = files.reduce((sum, file) => sum + file.data.size, 0) || 1;
  const parts = [], central = [];
  let offset = 0, read = 0;
  for (const [index, file] of files.entries()) {
    const name = encoder.encode(names[index]);
    const size = file.data.size;
    let crc = 0xffffffff;
    const reader = file.data.stream().getReader();
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      crc = crcOf(chunk.value, crc);
      read += chunk.value.length;
      onProgress(read / total);
    }
    crc = (crc ^ 0xffffffff) >>> 0;
    const large = size >= LIMIT || offset >= LIMIT;
    const local = new DataView(new ArrayBuffer(30 + name.length + (large ? 20 : 0)));
    local.setUint32(0, 0x04034b50, true); local.setUint16(4, large ? 45 : 20, true); local.setUint16(6, 0x0800, true);
    local.setUint16(10, dosTime, true); local.setUint16(12, dosDate, true); local.setUint32(14, crc, true);
    local.setUint32(18, large ? LIMIT : size, true); local.setUint32(22, large ? LIMIT : size, true);
    local.setUint16(26, name.length, true); local.setUint16(28, large ? 20 : 0, true);
    new Uint8Array(local.buffer).set(name, 30);
    if (large) {
      const extra = 30 + name.length;
      local.setUint16(extra, 1, true); local.setUint16(extra + 2, 16, true);
      local.setBigUint64(extra + 4, BigInt(size), true); local.setBigUint64(extra + 12, BigInt(size), true);
    }
    const entry = new DataView(new ArrayBuffer(46 + name.length + (large ? 28 : 0)));
    entry.setUint32(0, 0x02014b50, true); entry.setUint16(4, 45, true); entry.setUint16(6, large ? 45 : 20, true); entry.setUint16(8, 0x0800, true);
    entry.setUint16(12, dosTime, true); entry.setUint16(14, dosDate, true); entry.setUint32(16, crc, true);
    entry.setUint32(20, large ? LIMIT : size, true); entry.setUint32(24, large ? LIMIT : size, true);
    entry.setUint16(28, name.length, true); entry.setUint16(30, large ? 28 : 0, true); entry.setUint32(42, large ? LIMIT : offset, true);
    new Uint8Array(entry.buffer).set(name, 46);
    if (large) {
      const extra = 46 + name.length;
      entry.setUint16(extra, 1, true); entry.setUint16(extra + 2, 24, true);
      entry.setBigUint64(extra + 4, BigInt(size), true); entry.setBigUint64(extra + 12, BigInt(size), true); entry.setBigUint64(extra + 20, BigInt(offset), true);
    }
    parts.push(local.buffer, file.data);
    central.push(entry.buffer);
    offset += local.byteLength + size;
  }
  const centralSize = central.reduce((sum, buffer) => sum + buffer.byteLength, 0);
  const large = offset >= LIMIT || files.length >= 0xffff || centralSize >= LIMIT;
  const end = [];
  if (large) {
    const record = new DataView(new ArrayBuffer(56));
    record.setUint32(0, 0x06064b50, true); record.setBigUint64(4, 44n, true); record.setUint16(12, 45, true); record.setUint16(14, 45, true);
    record.setBigUint64(24, BigInt(files.length), true); record.setBigUint64(32, BigInt(files.length), true);
    record.setBigUint64(40, BigInt(centralSize), true); record.setBigUint64(48, BigInt(offset), true);
    const locator = new DataView(new ArrayBuffer(20));
    locator.setUint32(0, 0x07064b50, true); locator.setBigUint64(8, BigInt(offset + centralSize), true); locator.setUint32(16, 1, true);
    end.push(record.buffer, locator.buffer);
  }
  const last = new DataView(new ArrayBuffer(22));
  last.setUint32(0, 0x06054b50, true);
  last.setUint16(8, large ? 0xffff : files.length, true); last.setUint16(10, large ? 0xffff : files.length, true);
  last.setUint32(12, large ? LIMIT : centralSize, true); last.setUint32(16, large ? LIMIT : offset, true);
  end.push(last.buffer);
  return new Blob([...parts, ...central, ...end], { type: 'application/zip' });
}
/**
 * The files of a zip: Map(name -> text). Stored and deflated entries (a zip made again by the system's own tool).
 * `text: false`: Map(name -> bytes), an entry too big (or of another method) there as null, so it isn't taken for missing.
 */
export async function unzipFiles(bytes, { text = true } = {}) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) if (view.getUint32(i, true) === 0x06054b50) { end = i; break; }
  if (end < 0) throw new Error('not a zip');
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const decoder = new TextDecoder();
  const out = new Map();
  for (let index = 0; index < count; index++) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error('bad zip');
    const method = view.getUint16(at + 10, true), size = view.getUint32(at + 20, true), nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true), commentLength = view.getUint16(at + 32, true), local = view.getUint32(at + 42, true);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    at += 46 + nameLength + extraLength + commentLength;
    if (name.endsWith('/')) continue;
    if (size > MAX_ENTRY) { if (!text) out.set(name, null); continue; }
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const raw = bytes.subarray(start, start + size);
    const data = method === 0 ? raw : method === 8 ? await inflateRaw(raw) : null;
    if (data) out.set(name, text ? decoder.decode(data) : data);
    else if (!text) out.set(name, null);
  }
  return out;
}
