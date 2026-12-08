// The media downloader's Links, Archives, SVGs and Icons kinds: what a page's scan (utils/resource-scan.js) found, checked
// (the page is untrusted) and sorted out as the list's rows. Pure: the background fetches, this decides.
import { extensionOf, mediaName, safeFileName, splitName, dispositionName } from './media-files.js';

export const RESOURCE_KINDS = Object.freeze(['link', 'archive', 'svg', 'icon']);
export const LINK_TYPES = Object.freeze(['page', 'document', 'image', 'video', 'audio', 'archive', 'program', 'data', 'other']);
export const SVG_SOURCES = Object.freeze(['inline', 'image', 'css', 'object']);
export const ICON_ROLES = Object.freeze(['favicon', 'apple', 'mask', 'manifest', 'tile', 'social']);
export const LINKS_MAX = 3000;
export const SVGS_MAX = 300;
export const ICONS_MAX = 100;
const DATA_URL_MAX = 65536; // (what the downloads API takes as a data: URL)
const TEXT_MAX = 200;

export const ARCHIVE_EXTENSIONS = Object.freeze([
  'zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'tbz', 'tbz2', 'xz', 'txz', 'zst', 'tzst', 'lz', 'lzma', 'lz4', 'z', 'iso', 'dmg', 'cab', 'jar', 'war',
  'apk', 'xapk', 'apks', 'ipa', 'deb', 'rpm', 'cpio', 'arj', 'lzh', 'xpi', 'crx', 'whl', 'nupkg',
]);
const ARCHIVE_TYPES = {
  'application/zip': 'zip', 'application/x-zip-compressed': 'zip', 'application/x-zip': 'zip', 'application/vnd.rar': 'rar', 'application/x-rar-compressed': 'rar',
  'application/x-rar': 'rar', 'application/x-7z-compressed': '7z', 'application/x-tar': 'tar', 'application/gzip': 'gz', 'application/x-gzip': 'gz',
  'application/x-bzip2': 'bz2', 'application/x-xz': 'xz', 'application/zstd': 'zst', 'application/x-zstd': 'zst', 'application/x-lzip': 'lz',
  'application/x-iso9660-image': 'iso', 'application/x-apple-diskimage': 'dmg', 'application/vnd.ms-cab-compressed': 'cab', 'application/java-archive': 'jar',
  'application/vnd.android.package-archive': 'apk', 'application/x-debian-package': 'deb', 'application/vnd.debian.binary-package': 'deb',
  'application/x-rpm': 'rpm', 'application/x-redhat-package-manager': 'rpm', 'application/x-xpinstall': 'xpi', 'application/x-chrome-extension': 'crx',
};
const TYPE_EXTENSIONS = {
  page: ['', 'html', 'htm', 'xhtml', 'php', 'asp', 'aspx', 'jsp', 'cgi', 'shtml', 'cfm'],
  document: ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'rtf', 'txt', 'md', 'epub', 'mobi', 'pages', 'numbers', 'key', 'tex', 'djvu', 'xps'],
  image: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'svg', 'bmp', 'ico', 'tif', 'tiff', 'heic', 'heif', 'jxl', 'psd', 'raw', 'cr2', 'nef', 'dng'],
  video: ['mp4', 'm4v', 'webm', 'mkv', 'mov', 'avi', 'flv', 'wmv', 'ogv', '3gp', 'mpg', 'mpeg', 'm2ts', 'mts', 'm3u8', 'mpd'],
  audio: ['mp3', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'wav', 'flac', 'weba', 'wma', 'aif', 'aiff', 'mid', 'midi', 'm3u', 'pls'],
  program: ['exe', 'msi', 'msix', 'appx', 'pkg', 'mpkg', 'appimage', 'bin', 'run', 'sh', 'bat', 'cmd', 'ps1', 'app', 'snap', 'flatpak'],
  data: ['json', 'xml', 'csv', 'tsv', 'rss', 'atom', 'yaml', 'yml', 'sql', 'db', 'sqlite', 'ics', 'vcf', 'gpx', 'kml', 'kmz', 'torrent'],
};
const TYPE_OF_EXTENSION = new Map(Object.entries(TYPE_EXTENSIONS).flatMap(([type, list]) => list.map((extension) => [extension, type])));
const isWebUrl = (url) => typeof url === 'string' && /^https?:\/\//i.test(url) && url.length <= 8192;
const text = (value, max = TEXT_MAX) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const hostOf = (url) => { try { return new URL(url).hostname; } catch { return ''; } };
/** A URL without its #fragment (the same file). */
const withoutFragment = (url) => String(url).split('#')[0];

/** A URL's site: its host's last two names (three after a short second-level one: example.co.uk), or ''. */
export function siteDomain(url) {
  const names = hostOf(url).split('.').filter(Boolean);
  if (names.length < 2) return '';
  const count = names.length > 2 && names[names.length - 1].length === 2 && names[names.length - 2].length <= 3 ? 3 : 2;
  return names.slice(-count).join('.');
}

/**
 * The archive format a link is ('zip', 'gz', '7z'…), or '': by its address's extension, the name its download attribute or
 * Content-Disposition gives, or its Content-Type (a HEAD request's, asked only on demand).
 */
export function archiveFormat({ url = '', name = '', mime = '', disposition = '' } = {}) {
  const named = splitName(dispositionName(disposition) || (typeof name === 'string' ? name : ''))[1];
  if (ARCHIVE_EXTENSIONS.includes(named)) return named;
  const extension = extensionOf(url);
  if (ARCHIVE_EXTENSIONS.includes(extension)) return extension;
  return ARCHIVE_TYPES[String(mime || '').split(';')[0].trim().toLowerCase()] || '';
}

/** What a link points to (LINK_TYPES), guessed from its extension, a download attribute's name or a type attribute. */
export function linkType({ url = '', name = '', mime = '' } = {}) {
  if (archiveFormat({ url, name, mime })) return 'archive';
  const type = String(mime || '').split(';')[0].trim().toLowerCase();
  if (/^(image|video|audio)\//.test(type)) return type.split('/')[0];
  if (type === 'application/pdf') return 'document';
  if (type === 'text/html' || type === 'application/xhtml+xml') return 'page';
  const extension = splitName(name)[1] || extensionOf(url);
  if (!extension && /^ftp:/i.test(url)) return 'other';
  return TYPE_OF_EXTENSION.get(extension) || 'other';
}

/** The format a link's row shows and is saved with: its extension (an archive's), 'html' for a page, else ''. */
const formatOf = (url, type, name) => {
  const extension = splitName(name)[1] || extensionOf(url);
  if (extension && /^[a-z0-9]{1,5}$/.test(extension)) return extension;
  return type === 'page' ? 'html' : '';
};

/**
 * The Links and Archives rows from every frame's links: each address once (its #fragment aside), with the first text it was
 * given, the site it is on, what it seems to be. [{ key, kind, url, name, text, host, type, format, external, sources }].
 */
export function collectLinks(frames, pageUrl) {
  const site = siteDomain(pageUrl);
  const byUrl = new Map();
  for (const frame of Array.isArray(frames) ? frames : []) {
    for (const raw of Array.isArray(frame && frame.links) ? frame.links : []) {
      if (!raw || typeof raw.url !== 'string') continue;
      const url = withoutFragment(raw.url);
      if (!/^(https?|ftp):\/\//i.test(url) || url.length > 8192) continue;
      const known = byUrl.get(url);
      if (known) {
        known.count++;
        if (!known.text && text(raw.text)) known.text = text(raw.text);
        continue;
      }
      if (byUrl.size >= LINKS_MAX) continue;
      const downloadName = typeof raw.download === 'string' ? text(raw.download, 120) : '';
      const type = linkType({ url, name: downloadName, mime: text(raw.type, 100) });
      byUrl.set(url, { url, text: text(raw.text), downloadName, type, count: 1, mime: text(raw.type, 100) });
    }
  }
  const items = [];
  for (const link of byUrl.values()) {
    const host = hostOf(link.url);
    const external = !!site && siteDomain(link.url) !== site;
    const name = splitName(safeFileName(link.downloadName))[0] || mediaName({ url: link.url, title: link.text || host });
    const format = formatOf(link.url, link.type, link.downloadName);
    const base = { url: link.url, name, text: link.text, host, external, sources: ['page'], ...(link.count > 1 ? { count: link.count } : {}) };
    items.push({ ...base, key: `link:${link.url}`, kind: 'link', type: link.type, format });
    const archive = archiveFormat({ url: link.url, name: link.downloadName, mime: link.mime });
    if (archive) items.push({ ...base, key: `archive:${link.url}`, kind: 'archive', type: 'archive', format: archive });
  }
  return items;
}

/** An archive's row from a link a HEAD request said is one (Content-Type or Content-Disposition), or null. */
export function archiveFromProbe(link, { mime = '', disposition = '', size = 0 } = {}) {
  const format = archiveFormat({ url: link.url, mime, disposition });
  if (!format) return null;
  const named = splitName(safeFileName(dispositionName(disposition)))[0];
  return { ...link, key: `archive:${link.url}`, kind: 'archive', type: 'archive', format, ...(named ? { name: named } : {}), ...(size > 0 ? { size } : {}) };
}

/** A data: URL for SVG markup, as short as it can be (only what a URL can't hold is escaped). */
export function svgDataUrl(markup) {
  return `data:image/svg+xml,${String(markup).replace(/[\r\n%#()<>?[\\\]^`{|}"]/g, encodeURIComponent)}`;
}

/** The SVGs rows: inline ones (as data: URLs), pictures, CSS backgrounds and embedded files; each once. */
export function collectSvgs(frames, pageTitle = '') {
  const items = [], seen = new Set();
  let index = 0;
  for (const frame of Array.isArray(frames) ? frames : []) {
    for (const raw of Array.isArray(frame && frame.svgs) ? frame.svgs : []) {
      if (!raw || typeof raw !== 'object' || items.length >= SVGS_MAX) continue;
      const source = SVG_SOURCES.includes(raw.source) ? raw.source : 'image';
      let url = '';
      if (source === 'inline') {
        if (typeof raw.markup !== 'string' || !/^<svg[\s>]/i.test(raw.markup)) continue;
        url = svgDataUrl(raw.markup);
      } else if (typeof raw.url === 'string' && (isWebUrl(raw.url) || /^data:image\/svg\+xml[,;]/i.test(raw.url))) url = raw.url;
      if (!url || url.length > (url.startsWith('data:') ? DATA_URL_MAX : 8192) || seen.has(url)) continue;
      seen.add(url);
      index++;
      const label = text(raw.name, 80);
      const name = safeFileName(label) || (url.startsWith('data:') ? '' : mediaName({ url, title: '' })) || `${safeFileName(pageTitle, 60) || 'image'} ${index}`;
      const number = (value) => (Number.isFinite(value) && value > 0 ? Math.round(value) : 0);
      items.push({
        key: `svg:${url.startsWith('data:') ? `${index}:${url.length}:${url.slice(-40)}` : url}`, kind: 'svg', url, name, format: 'svg', type: source,
        width: number(raw.width), height: number(raw.height), sources: ['page'], ...(Number(raw.count) > 1 ? { count: Math.min(9999, Math.round(raw.count)) } : {}),
      });
    }
  }
  return items;
}

/** "32x32 16x16" (a link's sizes, a manifest icon's) as the largest square side, Infinity for "any" (an SVG), else 0. */
export function largestSize(sizes) {
  let best = 0;
  for (const size of String(sizes || '').toLowerCase().split(/\s+/)) {
    if (size === 'any') return Infinity;
    const match = /^(\d{1,5})x(\d{1,5})$/.exec(size);
    if (match) best = Math.max(best, Math.min(Number(match[1]), Number(match[2])) || Number(match[1]));
  }
  return best;
}

/** A web app manifest's icons: [{ url, sizes, type, purpose }] with their addresses made whole (from the manifest's). */
export function manifestIcons(manifest, manifestUrl) {
  if (!manifest || typeof manifest !== 'object' || !Array.isArray(manifest.icons)) return [];
  const icons = [];
  for (const icon of manifest.icons.slice(0, 50)) {
    if (!icon || typeof icon.src !== 'string') continue;
    let url = '';
    try { url = new URL(icon.src, manifestUrl).href; } catch { continue; }
    if (!isWebUrl(url) && !/^data:image\//i.test(url)) continue;
    icons.push({ url, sizes: text(icon.sizes, 100), type: text(icon.type, 60), purpose: text(icon.purpose, 60) });
  }
  return icons;
}

/** An icon's format: its type's, else its address's extension, else 'ico' for a favicon at /favicon.ico or 'png'. */
const iconFormat = (url, type) => {
  const fromType = /^image\/(png|jpeg|gif|webp|avif|svg\+xml|x-icon|vnd\.microsoft\.icon|bmp)$/i.exec(type || '');
  if (fromType) return { 'svg+xml': 'svg', 'x-icon': 'ico', 'vnd.microsoft.icon': 'ico', jpeg: 'jpg' }[fromType[1].toLowerCase()] || fromType[1].toLowerCase();
  const data = /^data:image\/(png|jpeg|gif|webp|svg\+xml|x-icon|vnd\.microsoft\.icon)/i.exec(url);
  if (data) return { 'svg+xml': 'svg', 'x-icon': 'ico', 'vnd.microsoft.icon': 'ico', jpeg: 'jpg' }[data[1].toLowerCase()] || data[1].toLowerCase();
  const extension = extensionOf(url);
  return ['png', 'ico', 'svg', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp'].includes(extension) ? extension.replace('jpeg', 'jpg') : 'png';
};

/**
 * The Icons rows: the page's favicons (and /favicon.ico, `fallback`, when it names none), Apple touch and Safari pinned tab
 * icons, its web app manifest's icons, Windows tiles and the pictures it gives social sites. Each once; the largest icon
 * (not a social picture) is marked `largest`. [{ key, kind, url, name, format, role, size, width, height, sizes, color }].
 */
export function discoverIcons({ icons = [], tiles = [], social = [], manifest = [], fallback = '' } = {}, pageUrl = '') {
  const host = hostOf(pageUrl).replace(/^www\./, '') || 'icon';
  const found = [];
  const seen = new Set();
  const add = (url, role, { sizes = '', type = '', color = '', width = 0, height = 0, purpose = '' } = {}) => {
    if (typeof url !== 'string' || found.length >= ICONS_MAX) return;
    if (!(isWebUrl(url) || (/^data:image\//i.test(url) && url.length <= DATA_URL_MAX))) return;
    const id = `${role}:${url}`;
    if (seen.has(id)) return;
    seen.add(id);
    const format = iconFormat(url, type);
    const side = largestSize(sizes) || Math.min(Number(width) || 0, Number(height) || 0) || Number(width) || 0;
    const scalable = side === Infinity || format === 'svg';
    const label = { favicon: 'favicon', apple: 'apple-touch-icon', mask: 'safari-pinned-tab', manifest: 'icon', tile: 'mstile', social: 'social' }[role];
    const sizeText = scalable ? '' : side ? `${side}x${side}` : '';
    found.push({
      key: `icon:${id}`, kind: 'icon', url, name: safeFileName([host, label, sizeText].filter(Boolean).join(' ')), format, role, type: role, sources: ['page'],
      size: 0, side: scalable ? 0 : side, ...(scalable ? { scalable: true } : {}), ...(sizes ? { sizes: text(sizes, 100) } : {}), ...(text(color, 40) ? { color: text(color, 40) } : {}),
      ...(Number(width) > 0 && Number(height) > 0 ? { width: Number(width), height: Number(height) } : side && !scalable ? { width: side, height: side } : {}),
      ...(purpose ? { purpose: text(purpose, 60) } : {}),
    });
  };
  for (const icon of Array.isArray(icons) ? icons : []) {
    if (!icon) continue;
    const role = icon.rel === 'apple-touch-icon' ? 'apple' : icon.rel === 'mask-icon' ? 'mask' : 'favicon';
    add(icon.url, role, { ...icon, sizes: icon.sizes || (role === 'apple' ? '180x180' : '') });
  }
  if (fallback && !found.some((icon) => icon.role === 'favicon')) add(fallback, 'favicon', { type: 'image/x-icon' });
  for (const icon of Array.isArray(manifest) ? manifest : []) if (icon) add(icon.url, 'manifest', icon);
  for (const tile of Array.isArray(tiles) ? tiles : []) {
    if (!tile) continue;
    const size = /(\d+)x(\d+)/.exec(tile.name || '');
    add(tile.url, 'tile', size ? { width: Number(size[1]), height: Number(size[2]) } : { sizes: '144x144' });
  }
  for (const picture of Array.isArray(social) ? social : []) if (picture) add(picture.url, 'social', picture);
  const ranked = found.filter((icon) => icon.role !== 'social' && icon.role !== 'mask');
  const largest = ranked.find((icon) => icon.scalable) || ranked.reduce((best, icon) => (!best || icon.side > best.side ? icon : best), null);
  if (largest) largest.largest = true;
  return found;
}
