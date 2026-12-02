// QR codes, made here: nothing is sent anywhere (ISO/IEC 18004). Text goes in as digits or the 45 alphanumeric
// characters where that is shorter, else as UTF-8 bytes; any error correction level (L, M, Q, H), versions 1–40, the mask
// the standard's penalty rules like best. The scanner (utils/qr-scan.js) shares the field, the block layout, the
// function patterns and the format and version words.

/** The error correction levels, from the least (7% of the code can be lost) to the most (30%). */
export const ECC_LEVELS = Object.freeze(['L', 'M', 'Q', 'H']);
const FORMAT_LEVEL = { L: 1, M: 0, Q: 3, H: 2 }; // the two bits the format word gives each
export const ALPHANUMERIC = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';

// GF(256) with the polynomial x^8 + x^4 + x^3 + x^2 + 1, generator 2.
const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = x; LOG[x] = i;
  x <<= 1;
  if (x & 0x100) x ^= 0x11d;
}
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
export const gfMultiply = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
export const gfDivide = (a, b) => (a ? EXP[(LOG[a] + 255 - LOG[b]) % 255] : 0);
/** 2 to the power `n` (any whole number, negative too). */
export const gfPower = (n) => EXP[((n % 255) + 255) % 255];

const generators = new Map();
// The Reed–Solomon generator of `degree`, (x - 2^0)(x - 2^1)…, its coefficients highest first.
function generator(degree) {
  if (generators.has(degree)) return generators.get(degree);
  let polynomial = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(polynomial.length + 1).fill(0);
    for (let j = 0; j < polynomial.length; j++) { next[j] ^= polynomial[j]; next[j + 1] ^= gfMultiply(polynomial[j], EXP[i]); }
    polynomial = next;
  }
  generators.set(degree, polynomial);
  return polynomial;
}
/** The `degree` error correction codewords of `data` (bytes). */
export function reedSolomon(data, degree) {
  const polynomial = generator(degree), result = new Array(degree).fill(0);
  for (const byte of data) {
    const factor = byte ^ result.shift();
    result.push(0);
    if (factor) for (let i = 0; i < degree; i++) result[i] ^= gfMultiply(polynomial[i + 1], factor);
  }
  return result;
}

// Per level (L, M, Q, H) and version (index 1–40): the error correction codewords of each block, and the blocks.
const ECC_PER_BLOCK = [
  [0, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
  [0, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  [0, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
];
const BLOCKS = [
  [0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
  [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
  [0, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
  [0, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81],
];

/** How many modules of a `version` code carry data and error correction (the rest are its patterns and words). */
export function dataModules(version) {
  let result = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const alignments = Math.floor(version / 7) + 2;
    result -= (25 * alignments - 10) * alignments - 55;
    if (version >= 7) result -= 36;
  }
  return result;
}
/** How a `version` code at `level` splits its codewords into blocks. */
export function blockLayout(version, level) {
  const index = ECC_LEVELS.indexOf(level);
  const blocks = BLOCKS[index][version], eccPerBlock = ECC_PER_BLOCK[index][version], total = dataModules(version) >> 3;
  return { blocks, eccPerBlock, total, shortBlocks: blocks - (total % blocks), shortLength: Math.floor(total / blocks), dataCodewords: total - blocks * eccPerBlock };
}
/** The data length of each block (the short blocks first, one codeword shorter). */
const blockDataLengths = ({ blocks, eccPerBlock, shortBlocks, shortLength }) => Array.from({ length: blocks }, (_, i) => shortLength - eccPerBlock + (i < shortBlocks ? 0 : 1));

/** The centres of the alignment patterns, the same across and down. */
export function alignmentPositions(version) {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2, size = version * 4 + 17;
  const step = Math.floor((version * 8 + count * 3 + 5) / (count * 4 - 4)) * 2;
  const result = [6];
  for (let position = size - 7; result.length < count; position -= step) result.splice(1, 0, position);
  return result;
}

/** The 15-bit format word of `level` and `mask`, masked as written. */
export function formatWord(level, mask) {
  const data = (FORMAT_LEVEL[level] << 3) | mask;
  let remainder = data;
  for (let i = 0; i < 10; i++) remainder = (remainder << 1) ^ ((remainder >>> 9) * 0x537);
  return ((data << 10) | remainder) ^ 0x5412;
}
/** The 18-bit version word (versions 7 and up write one). */
export function versionWord(version) {
  let remainder = version;
  for (let i = 0; i < 12; i++) remainder = (remainder << 1) ^ ((remainder >>> 11) * 0x1f25);
  return (version << 12) | remainder;
}
/** Where the two copies of the format word go, bit 0 first, as [x, y]. */
export function formatPositions(size) {
  const first = [], second = [];
  for (let i = 0; i <= 5; i++) first.push([8, i]);
  first.push([8, 7], [8, 8], [7, 8]);
  for (let i = 9; i < 15; i++) first.push([14 - i, 8]);
  for (let i = 0; i < 8; i++) second.push([size - 1 - i, 8]);
  for (let i = 8; i < 15; i++) second.push([8, size - 15 + i]);
  return [first, second];
}
/** Where the two copies of the version word go, bit 0 first, as [x, y]. */
export function versionPositions(size) {
  const first = [], second = [];
  for (let i = 0; i < 18; i++) {
    const a = size - 11 + (i % 3), b = Math.floor(i / 3);
    first.push([a, b]); second.push([b, a]);
  }
  return [first, second];
}

/** The eight masks: whether the module at (x, y) is flipped. */
export const MASKS = Object.freeze([
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
]);

/**
 * A `version` code's patterns: { size, modules, reserved } (rows of 0 / 1), with the finders, separators, timing and
 * alignment patterns, the version word, and the format word's places kept (all light but the dark module).
 */
export function functionPatterns(version) {
  const size = version * 4 + 17;
  const modules = Array.from({ length: size }, () => new Uint8Array(size)), reserved = Array.from({ length: size }, () => new Uint8Array(size));
  const set = (x, y, dark) => { modules[y][x] = dark ? 1 : 0; reserved[y][x] = 1; };
  for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  for (const [centerX, centerY] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const x = centerX + dx, y = centerY + dy;
      if (x < 0 || y < 0 || x >= size || y >= size) continue;
      const ring = Math.max(Math.abs(dx), Math.abs(dy));
      set(x, y, ring !== 2 && ring !== 4);
    }
  }
  const positions = alignmentPositions(version), last = positions.length - 1;
  positions.forEach((centerX, i) => positions.forEach((centerY, j) => {
    if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return; // (where the finders are)
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(centerX + dx, centerY + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }));
  for (const copy of formatPositions(size)) for (const [x, y] of copy) set(x, y, 0);
  set(8, size - 8, 1);
  if (version >= 7) {
    const word = versionWord(version);
    for (const copy of versionPositions(size)) copy.forEach(([x, y], i) => set(x, y, (word >>> i) & 1));
  }
  return { size, modules, reserved };
}

/** The data modules in the order the codewords' bits fill them (up and down two columns at a time, from the right), as x, y pairs. */
export function dataOrder(size, reserved) {
  const order = [];
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5; // (the timing pattern's column)
    const upward = ((right + 1) & 2) === 0;
    for (let step = 0; step < size; step++) {
      const y = upward ? size - 1 - step : step;
      for (let j = 0; j < 2; j++) if (!reserved[y][right - j]) order.push(right - j, y);
    }
  }
  return order;
}

/** The blocks a code's codewords (as read, interleaved) are: [{ bytes: data then error correction, dataLength }]. */
export function deinterleave(codewords, version, level) {
  const layout = blockLayout(version, level);
  const blocks = blockDataLengths(layout).map((dataLength) => ({ dataLength, bytes: [] }));
  let k = 0;
  for (let i = 0; i <= layout.shortLength - layout.eccPerBlock; i++) for (const block of blocks) if (i < block.dataLength) block.bytes.push(codewords[k++]);
  for (let i = 0; i < layout.eccPerBlock; i++) for (const block of blocks) block.bytes.push(codewords[k++]);
  return blocks;
}
// The data codewords split into blocks, each with its error correction, interleaved as they are written.
function interleave(data, version, level) {
  const layout = blockLayout(version, level);
  const blocks = [];
  let k = 0;
  for (const length of blockDataLengths(layout)) {
    const part = data.slice(k, k + length);
    k += length;
    blocks.push({ data: part, ecc: reedSolomon(part, layout.eccPerBlock) });
  }
  const result = [];
  for (let i = 0; i <= layout.shortLength - layout.eccPerBlock; i++) for (const block of blocks) if (i < block.data.length) result.push(block.data[i]);
  for (let i = 0; i < layout.eccPerBlock; i++) for (const block of blocks) result.push(block.ecc[i]);
  return result;
}

const MODES = { numeric: { indicator: 1, countBits: [10, 12, 14] }, alphanumeric: { indicator: 2, countBits: [9, 11, 13] }, byte: { indicator: 4, countBits: [8, 16, 16] } };
const countBits = (mode, version) => MODES[mode].countBits[version < 10 ? 0 : version < 27 ? 1 : 2];
const appendBits = (bits, value, length) => { for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1); };

/** `text` as one segment: { mode, count, bits }: digits only as numbers, the 45 alphanumeric characters as such, else UTF-8 bytes. */
export function makeSegment(text) {
  const bits = [];
  if (/^\d*$/.test(text)) {
    for (let i = 0; i < text.length; i += 3) {
      const group = text.slice(i, i + 3);
      appendBits(bits, Number(group), group.length * 3 + 1);
    }
    return { mode: 'numeric', count: text.length, bits };
  }
  if ([...text].every((character) => ALPHANUMERIC.includes(character))) {
    for (let i = 0; i < text.length; i += 2) {
      if (i + 1 < text.length) appendBits(bits, ALPHANUMERIC.indexOf(text[i]) * 45 + ALPHANUMERIC.indexOf(text[i + 1]), 11);
      else appendBits(bits, ALPHANUMERIC.indexOf(text[i]), 6);
    }
    return { mode: 'alphanumeric', count: text.length, bits };
  }
  const bytes = new TextEncoder().encode(text);
  for (const byte of bytes) appendBits(bits, byte, 8);
  return { mode: 'byte', count: bytes.length, bits };
}

/** The smallest version from `minimum` that holds `segment` at `level`, or 0 when none does. */
export function fittingVersion(segment, level, minimum = 1) {
  for (let version = Math.max(1, minimum); version <= 40; version++) {
    const length = countBits(segment.mode, version);
    if (segment.count < 2 ** length && 4 + length + segment.bits.length <= blockLayout(version, level).dataCodewords * 8) return version;
  }
  return 0;
}

// How bad a masked code looks to a reader (the standard's four rules): long runs, 2×2 blocks, things like a finder, and
// too much dark or light.
function penalty(modules, size) {
  let score = 0;
  const line = new Uint8Array(size + 8);
  const finderLike = (i) => line[i] && !line[i + 1] && line[i + 2] && line[i + 3] && line[i + 4] && !line[i + 5] && line[i + 6];
  const scoreLine = () => {
    let run = 0;
    for (let i = 4; i < size + 4; i++) {
      if (i > 4 && line[i] === line[i - 1]) { run++; if (run === 5) score += 3; else if (run > 5) score++; } else run = 1;
    }
    for (let i = 0; i + 11 <= line.length; i++) {
      if (finderLike(i) && !line[i + 7] && !line[i + 8] && !line[i + 9] && !line[i + 10]) score += 40;
      if (!line[i] && !line[i + 1] && !line[i + 2] && !line[i + 3] && finderLike(i + 4)) score += 40;
    }
  };
  for (let y = 0; y < size; y++) { for (let x = 0; x < size; x++) line[x + 4] = modules[y][x]; scoreLine(); }
  for (let x = 0; x < size; x++) { for (let y = 0; y < size; y++) line[y + 4] = modules[y][x]; scoreLine(); }
  let dark = 0;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    dark += modules[y][x];
    if (x < size - 1 && y < size - 1) {
      const color = modules[y][x];
      if (color === modules[y][x + 1] && color === modules[y + 1][x] && color === modules[y + 1][x + 1]) score += 3;
    }
  }
  const total = size * size;
  score += Math.max(0, Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1) * 10;
  return score;
}

/**
 * `text` as a QR code: { version, level, mask, size, modules } (rows of 0 / 1, 1 dark), without the quiet zone around it.
 * `level`: L, M, Q or H; `minVersion`: no smaller; `mask`: 0–7, else the one that scores best. Throws a RangeError with
 * code 'too-long' when the text doesn't fit a version 40 code at that level.
 */
export function encodeQr(text, { level = 'M', minVersion = 1, mask = -1 } = {}) {
  if (!ECC_LEVELS.includes(level)) throw new RangeError('Unknown error correction level: ' + level);
  const segment = makeSegment(String(text));
  const version = fittingVersion(segment, level, minVersion);
  if (!version) throw Object.assign(new RangeError('Too long for a QR code'), { code: 'too-long' });
  const capacity = blockLayout(version, level).dataCodewords * 8;
  const bits = [];
  appendBits(bits, MODES[segment.mode].indicator, 4);
  appendBits(bits, segment.count, countBits(segment.mode, version));
  bits.push(...segment.bits);
  appendBits(bits, 0, Math.min(4, capacity - bits.length));
  appendBits(bits, 0, (8 - (bits.length % 8)) % 8);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((byte, bit) => (byte << 1) | bit, 0));
  for (let pad = 0xec; data.length < capacity / 8; pad ^= 0xec ^ 0x11) data.push(pad);
  const codewords = interleave(data, version, level);
  const { size, modules, reserved } = functionPatterns(version);
  const order = dataOrder(size, reserved);
  for (let i = 0; i < codewords.length * 8; i++) modules[order[2 * i + 1]][order[2 * i]] = (codewords[i >> 3] >>> (7 - (i & 7))) & 1;
  const masked = (choice) => {
    const result = modules.map((row) => row.slice());
    const flip = MASKS[choice];
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!reserved[y][x] && flip(x, y)) result[y][x] ^= 1;
    const word = formatWord(level, choice);
    for (const copy of formatPositions(size)) copy.forEach(([x, y], i) => { result[y][x] = (word >>> i) & 1; });
    return result;
  };
  let best = null;
  for (let choice = 0; choice < 8; choice++) {
    if (mask >= 0 && choice !== mask) continue;
    const result = masked(choice), score = mask >= 0 ? 0 : penalty(result, size);
    if (!best || score < best.score) best = { mask: choice, modules: result, score };
  }
  return { version, level, mask: best.mask, size, modules: best.modules };
}

/** An SVG path of the code's dark modules, a `margin` of light ones around it (each module 1 × 1), one rectangle per run. */
export function qrPath({ modules, size }, margin = 4) {
  let path = '';
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (!modules[y][x]) continue;
      let run = 1;
      while (x + run < size && modules[y][x + run]) run++;
      path += `M${x + margin} ${y + margin}h${run}v1h-${run}z`;
      x += run - 1;
    }
  }
  return path;
}
const attribute = (value) => String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
/**
 * The code as an SVG document (text): `margin` modules of quiet zone (4, as the standard asks), `foreground` and
 * `background` colours, `pixels` wide and high (else as many as the modules), and `logo`: an image's address to show in
 * the middle on a background-coloured square, `logoSize` of the width (as much as level H's error correction allows).
 */
export function qrSvg(code, { margin = 4, foreground = '#000000', background = '#ffffff', pixels = 0, logo = '', logoSize = 0.22 } = {}) {
  const width = code.size + margin * 2, side = pixels || width;
  let logoPart = '';
  if (logo) {
    const box = width * logoSize, at = (width - box) / 2, pad = box * 0.12;
    logoPart = `<rect x="${at}" y="${at}" width="${box}" height="${box}" rx="${box * 0.18}" fill="${attribute(background)}"/>`
      + `<image x="${at + pad}" y="${at + pad}" width="${box - pad * 2}" height="${box - pad * 2}" href="${attribute(logo)}" preserveAspectRatio="xMidYMid meet"/>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${width}" width="${side}" height="${side}" shape-rendering="crispEdges">`
    + `<rect width="${width}" height="${width}" fill="${attribute(background)}"/><path d="${qrPath(code, margin)}" fill="${attribute(foreground)}"/>${logoPart}</svg>`;
}
/** The code drawn as RGBA pixels (ImageData's layout): `scale` pixels a module, `margin` modules around; for tests and the scanner's checks. */
export function qrPixels({ modules, size }, { scale = 4, margin = 4, dark = [0, 0, 0], light = [255, 255, 255] } = {}) {
  const width = (size + margin * 2) * scale, data = new Uint8ClampedArray(width * width * 4);
  for (let y = 0; y < width; y++) for (let x = 0; x < width; x++) {
    const moduleX = Math.floor(x / scale) - margin, moduleY = Math.floor(y / scale) - margin;
    const isDark = moduleX >= 0 && moduleY >= 0 && moduleX < size && moduleY < size && modules[moduleY][moduleX];
    const color = isDark ? dark : light, at = (y * width + x) * 4;
    data[at] = color[0]; data[at + 1] = color[1]; data[at + 2] = color[2]; data[at + 3] = 255;
  }
  return { data, width, height: width };
}
